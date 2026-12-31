"""The audit bundle: everything needed to verify an event's draws offline, in one JSON file.

A bundle is the event's log up to one audit record, ``upto``: the frozen list (public IDs and
hashes only, never private columns), the draw events to replay with ``glassbowl-draw``, each
batch's commitment, beacon and winners, and the hash-chained audit records themselves. It is a pure
function of the append-only log, so ``/bundles/{upto}`` never changes and is cached for good.

The latest bundle stops just before the first draw record that isn't public yet (a reveal held
back in a live-off round, until its round ends or the event closes): the audit chain and the draw
log must be contiguous to verify and replay, so nothing after that point can be included until
it's published.

Building is the expensive part (a replay of every batch over up to 20,000 entries), and anyone
can ask for any ``upto``. So the frozen list's JSON is rendered once per event, replayed batches
are kept per draw prefix (every ``upto`` between two draw records shares them), and only one
bundle is built at a time.
"""

import asyncio
import json
import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from glassbowl_draw import ALGORITHM
from glassbowl_draw.merkle import entry_leaf_from_hash, leaf_hash
from glassbowl_server.audit.chain import AuditRecord, format_time
from glassbowl_server.cpu import in_thread
from glassbowl_server.draws.replays import Replays
from glassbowl_server.errors import NotFoundError
from glassbowl_server.live.caches import ResultCache, VersionCache
from glassbowl_server.live.publication import DRAW_PREFIX, Publication
from glassbowl_server.models import Event
from glassbowl_server.repositories.audit import AuditRepository
from glassbowl_server.repositories.entries import EntryRepository, ReplayRow
from glassbowl_server.services.live import (
    FROZEN,
    PUBLIC_PREFIX,
    batch_json,
    beacon_json,
    publication_of,
    require_event,
    stable_json,
)

FORMAT = "glassbowl-bundle/v1"
_ENTRIES_SLOT = "\0entries\0"
"""Stands in for the frozen list while the rest is encoded; the list's JSON is spliced in."""

type Batches = list[dict[str, Any]]


def bundle_url(event_id: uuid.UUID, upto: int) -> str:
    return f"{PUBLIC_PREFIX}/{event_id}/bundles/{upto}"


def _bytes_cache(size: int) -> ResultCache[bytes]:
    return ResultCache(size)


def _batches_cache() -> ResultCache[Batches]:
    return ResultCache(64)


@dataclass
class BundleCaches:
    bundles: ResultCache[bytes] = field(default_factory=lambda: _bytes_cache(8))
    entries: ResultCache[bytes] = field(default_factory=lambda: _bytes_cache(4))
    """The frozen list's JSON per event (key ``(event, 0)``); it never changes after the freeze."""
    batches: ResultCache[Batches] = field(default_factory=_batches_cache)
    """Replayed batches per ``(event, seq of the last draw record included)``."""
    latest: VersionCache = field(default_factory=lambda: VersionCache(1.0))
    """The newest bundle's ``upto`` per event, held and forgotten like the public version."""
    building: asyncio.Semaphore = field(default_factory=lambda: asyncio.Semaphore(1))

    def clear(self) -> None:
        for cache in (self.bundles, self.entries, self.batches):
            cache.clear()
        self.latest.clear()


def _public_prefix(records: list[AuditRecord], publication: Publication) -> int:
    """The last seq before the first draw record that isn't public yet."""
    for record in records:
        if record.type.startswith(DRAW_PREFIX) and not publication.is_public(record.seq):
            return record.seq - 1
    return records[-1].seq if records else 0


class BundleService:
    def __init__(self, session: AsyncSession, caches: BundleCaches, replays: Replays) -> None:
        self.session = session
        self.caches = caches
        self.replays = replays

    async def latest(self, event_id: uuid.UUID) -> int:
        """The newest bundle's ``upto``, held like the public version."""
        return await self.caches.latest.get_or_read(event_id, lambda: self._read_latest(event_id))

    async def _read_latest(self, event_id: uuid.UUID) -> int:
        records, publication = await self._log(event_id)
        return _public_prefix(records, publication)

    async def bundle(self, event_id: uuid.UUID, upto: int) -> bytes:
        cached = self.caches.bundles.get((event_id, upto))
        if cached is not None:
            return cached
        return await self.caches.bundles.flights.run(
            (event_id, upto), lambda: self._build(event_id, upto)
        )

    async def _build(self, event_id: uuid.UUID, upto: int) -> bytes:
        records, publication = await self._log(event_id)
        if not 1 <= upto <= _public_prefix(records, publication):
            raise NotFoundError(f"there's no public bundle up to record {upto}")
        included = [r for r in records if r.seq <= upto]
        draws = [r for r in included if r.type.startswith(DRAW_PREFIX)]
        frozen = next((r for r in included if r.type == FROZEN), None)
        async with self.caches.building:
            entries = await self._entries(event_id) if frozen is not None else None
            batches = await self._batches(event_id, draws, publication)
            body = await in_thread(
                _render, event_id, upto, included, draws, frozen, entries, batches
            )
        self.caches.bundles.put((event_id, upto), body)
        return body

    async def entries(self, event_id: uuid.UUID) -> bytes:
        """The frozen list on its own, for the audit page's "find your ID": each public ID with
        the hash of its private columns and its Merkle leaf hash. Never changes once frozen."""
        event = await self.session.get(Event, event_id)
        if event is None or event.frozen_at is None:
            raise NotFoundError("there's no frozen entry list for this event")
        return await self._entries(event_id)

    async def _entries(self, event_id: uuid.UUID) -> bytes:
        cached = self.caches.entries.get((event_id, 0))
        if cached is None:
            rows = await EntryRepository(self.session, event_id).for_replay()
            cached = await in_thread(_entries_json, rows)
            self.caches.entries.put((event_id, 0), cached)
        return cached

    async def _batches(
        self, event_id: uuid.UUID, draws: list[AuditRecord], publication: Publication
    ) -> Batches:
        """The batches after ``draws``. Beacons come with reveals, which are draw records, so
        every ``upto`` with the same last draw record has the same batches."""
        if not draws:
            return []
        last = draws[-1].seq
        cached = self.caches.batches.get((event_id, last))
        if cached is None:
            entries = EntryRepository(self.session, event_id)
            events = [_event(r) for r in draws]
            replayed = await self.replays.batches(event_id, events, entries.for_replay)
            by_record = {r.seq: r for r in draws}
            commitments = publication.commitments[: len(replayed)]
            cached = [
                batch_json(batch, beacon_json(commitment, by_record, last))
                for batch, commitment in zip(replayed, commitments, strict=True)
            ]
            self.caches.batches.put((event_id, last), cached)
        return cached

    async def _log(self, event_id: uuid.UUID) -> tuple[list[AuditRecord], Publication]:
        await require_event(self.session, event_id)
        records = await AuditRepository(self.session, event_id).records()
        return records, await publication_of(self.session, event_id, records)


def _event(record: AuditRecord) -> dict[str, Any]:
    event: dict[str, Any] = dict(record.payload["event"])  # type: ignore[arg-type]
    return event


def _entries_json(rows: list[ReplayRow]) -> bytes:
    """The frozen list as the pool commits to it: each ID with the hash of its private columns,
    and the Merkle leaf hash for checking ``poolRoot`` without the engine."""
    listed = []
    for row in rows:
        leaf = leaf_hash(entry_leaf_from_hash(row.public_id, row.private_hash)).hex()
        listed.append({"id": row.public_id, "privateHash": row.private_hash, "leafHash": leaf})
    return stable_json(listed)


def _render(  # noqa: PLR0913, PLR0917 - the parts of one bundle
    event_id: uuid.UUID,
    upto: int,
    records: list[AuditRecord],
    draws: list[AuditRecord],
    frozen: AuditRecord | None,
    entries: bytes | None,
    batches: Batches,
) -> bytes:
    body: dict[str, Any] = {
        "format": FORMAT,
        "algorithm": ALGORITHM,
        "event": str(event_id),
        "raffleId": str(event_id),
        "upto": upto,
        "entries": None,
        "draws": [_event(r) for r in draws],
        "batches": batches,
        "audit": [
            {
                "seq": r.seq,
                "type": r.type,
                "at": format_time(r.at),
                "payload": dict(r.payload),
                "prevHash": r.prev_hash.hex(),
                "hash": r.hash.hex(),
            }
            for r in records
        ],
    }
    if frozen is None or entries is None:
        return stable_json(body)
    body["entries"] = {
        "count": frozen.payload["count"],
        "poolRoot": frozen.payload["poolRoot"],
        "list": _ENTRIES_SLOT,
    }
    encoded = stable_json(body)
    slot = json.dumps(_ENTRIES_SLOT).encode()
    assert encoded.count(slot) == 1
    return encoded.replace(slot, entries)
