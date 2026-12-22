"""Each event's draw log replayed so far, kept in memory and extended with new events.

Without it, every round read, draw, redraw, void and reveal replays the whole log: a Merkle root
over the pool for every batch ever committed, seconds of CPU at 20,000 entries and 50 batches.
With it, a poll whose log hasn't changed replays nothing, and a new event costs one step.

For each event the replay after every event of its log is kept (copies share all but the batches
an event can still change, so each costs little). A request is served from the longest kept
prefix it shares with the log: an earlier batch's public result, which replays the log only up to
that batch, is a lookup too. A kept replay can be stale but never wrong: only events that match
the request's own are reused.
"""

import uuid
from collections import OrderedDict
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from typing import Any

from glassbowl_draw.raffle import Batch, Replay
from glassbowl_server.cpu import in_thread
from glassbowl_server.draws import cold
from glassbowl_server.repositories.entries import ReplayRow

type EntrySource = Callable[[], Awaitable[Sequence[ReplayRow]]]
"""Loads the frozen list; called only when nothing is kept for the event."""

DEFAULT_SIZE = 8
"""Events kept. At 20,000 entries and 50 batches a replay holds about 8 MB of pool lists."""


@dataclass(frozen=True)
class _Kept:
    events: list[dict[str, Any]]
    states: list[Replay]
    """``states[n]`` is the replay after the first ``n`` events."""


class Replays:
    def __init__(self, size: int = DEFAULT_SIZE) -> None:
        self.size = size
        self._kept: OrderedDict[uuid.UUID, _Kept] = OrderedDict()

    async def batches(
        self,
        event_id: uuid.UUID,
        events: list[dict[str, Any]],
        entries: EntrySource,
        *,
        keep: bool = True,
        prepare: bool = False,
    ) -> list[Batch]:
        """The batches after ``events`` (the event's draw log, or a prefix of it). Raises the
        engine's ``ReplayError`` for an event the rules don't allow.

        ``keep=False`` is for events not logged yet (checking a new event before logging it): the
        result isn't kept, so a step that's never logged can't stand in for the log.
        ``prepare=True`` keeps a replay even of an empty log (the list loaded and its leaves
        hashed), so a step checked next doesn't start from scratch; without it an empty log, as
        polls before the first draw see, costs nothing."""
        if not events and not prepare:
            return []
        kept = self._kept.get(event_id)
        if kept is not None:
            self._kept.move_to_end(event_id)
            shared = _shared(kept.events, events)
            if shared == len(events):
                return kept.states[shared].batches
            # Some new events: small, and they need the kept state, so a thread.
            new = await in_thread(cold.extended, kept.states[shared], events[shared:])
            states = [*kept.states[: shared + 1], *new]
        else:
            # From scratch: the big job, but the Rust engine releases the GIL while it hashes and
            # replays, so a thread doesn't hold up the event loop (and nothing is copied back).
            rows = [(row.public_id, row.private_hash) for row in await entries()]
            states = await in_thread(cold.replay, str(event_id), rows, events)
        if keep:
            self._keep(event_id, _Kept(list(events), states))
        return states[-1].batches

    def clear(self) -> None:
        self._kept.clear()

    def _keep(self, event_id: uuid.UUID, kept: _Kept) -> None:
        current = self._kept.get(event_id)
        if current is not None and len(current.events) > len(kept.events):
            return  # a concurrent request, or the log itself, got further; keep that one
        self._kept[event_id] = kept
        self._kept.move_to_end(event_id)
        while len(self._kept) > self.size:
            self._kept.popitem(last=False)


def _shared(kept: list[dict[str, Any]], events: list[dict[str, Any]]) -> int:
    """How many leading events the two logs have in common."""
    count = 0
    for a, b in zip(kept, events, strict=False):
        if a != b:
            break
        count += 1
    return count
