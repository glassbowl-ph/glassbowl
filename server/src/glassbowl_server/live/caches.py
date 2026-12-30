"""In-memory caches for public views: each computed once per key, however many ask at once.

Public views are polled by every projector and phone at an event, so these keep that to one
database read per event and moment, and none at all once clients stop asking.
"""

import asyncio
import time
import uuid
from collections import OrderedDict
from collections.abc import Awaitable, Callable, Hashable


class SingleFlight[T]:
    """At most one computation per key at a time: callers that arrive while one runs share its
    result. When the version moves, every phone asks for the same new result at once."""

    def __init__(self) -> None:
        self._running: dict[Hashable, asyncio.Future[T]] = {}

    async def run(self, key: Hashable, compute: Callable[[], Awaitable[T]]) -> T:
        running = self._running.get(key)
        if running is not None:
            try:
                return await asyncio.shield(running)
            except asyncio.CancelledError:
                if running.cancelled():  # its caller went away, not ours: compute it ourselves
                    return await self.run(key, compute)
                raise
        future: asyncio.Future[T] = asyncio.get_running_loop().create_future()
        future.add_done_callback(lambda f: f.cancelled() or f.exception())  # no "never retrieved"
        self._running[key] = future
        try:
            value = await compute()
        except asyncio.CancelledError:
            future.cancel()
            raise
        except Exception as error:
            future.set_exception(error)
            raise
        else:
            future.set_result(value)
            return value
        finally:
            del self._running[key]


class VersionCache:
    """A number per event that only moves when its log does, held for ``ttl`` seconds: the
    public version, and the newest bundle's ``upto``. Polling clients cost at most one query per
    event per ``ttl``, and none at all once they stop.

    A logged change makes the event's version be forgotten as soon as its transaction commits
    (``forget``, wired through ``db.create_sessionmaker``), so the next poll sees it at once.
    Each forget bumps the event's generation, and a read stores its result only if the
    generation hasn't moved since it began: a read that started before the commit can't put the
    old version back. Generations are kept for every event changed since the process started,
    one integer each.
    """

    def __init__(self, ttl: float) -> None:
        self.ttl = ttl
        self._versions: dict[uuid.UUID, tuple[float, int]] = {}
        self._generations: dict[uuid.UUID, int] = {}
        self._clears = 0
        self._flights: SingleFlight[int] = SingleFlight()

    def get(self, event_id: uuid.UUID) -> int | None:
        held = self._versions.get(event_id)
        if held is None or held[0] <= time.monotonic():
            return None
        return held[1]

    async def get_or_read(self, event_id: uuid.UUID, read: Callable[[], Awaitable[int]]) -> int:
        """The held version, or ``read()``'s, shared by every caller that asks meanwhile."""
        cached = self.get(event_id)
        if cached is not None:
            return cached
        generation = self._generation(event_id)

        async def read_and_hold() -> int:
            version = await read()
            if self.ttl > 0 and self._generation(event_id) == generation:
                self._versions[event_id] = (time.monotonic() + self.ttl, version)
            return version

        # Keyed by generation too: a caller arriving after a forget doesn't join a read that
        # began before it.
        return await self._flights.run((event_id, generation), read_and_hold)

    def _generation(self, event_id: uuid.UUID) -> tuple[int, int]:
        return self._clears, self._generations.get(event_id, 0)

    def forget(self, event_id: uuid.UUID) -> None:
        self._versions.pop(event_id, None)
        self._generations[event_id] = self._generations.get(event_id, 0) + 1

    def clear(self) -> None:
        """Forget every event, including reads already running for events not held yet."""
        self._versions.clear()
        self._clears += 1


class ResultCache[V]:
    """Rendered public views, least recently used first out. They never change, so the only
    limit is memory."""

    def __init__(self, size: int = 256) -> None:
        self.size = size
        self._results: OrderedDict[tuple[uuid.UUID, int], V] = OrderedDict()
        self.flights: SingleFlight[V] = SingleFlight()

    def get(self, key: tuple[uuid.UUID, int]) -> V | None:
        if key in self._results:
            self._results.move_to_end(key)
        return self._results.get(key)

    def put(self, key: tuple[uuid.UUID, int], value: V) -> None:
        self._results[key] = value
        if len(self._results) > self.size:
            self._results.popitem(last=False)

    def clear(self) -> None:
        self._results.clear()
