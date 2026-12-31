"""Live updates: the public version, index and per-batch results, and the console's stream.

Public views need no account: the projector and audience phones poll the version, and when it
moves they fetch the index for that version and any result URLs they haven't seen. Indexes and
results are fixed once they exist (see ``live/publication.py``), so they're cached for good.
They hold entry IDs only, never labels: labels are private columns.
"""

import json
import uuid
from collections.abc import AsyncGenerator, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, cast

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from glassbowl_draw.raffle import Batch
from glassbowl_server.audit.chain import AuditRecord, format_time
from glassbowl_server.draws.replays import Replays
from glassbowl_server.errors import NotFoundError
from glassbowl_server.live.broker import Broker
from glassbowl_server.live.caches import ResultCache, VersionCache
from glassbowl_server.live.publication import (
    DRAW_PREFIX,
    EVENT_CLOSED,
    ROUND_CONFIGURED,
    Commitment,
    LogRecord,
    Publication,
    RoundRule,
    publish,
)
from glassbowl_server.models import Event
from glassbowl_server.repositories.audit import AuditRepository
from glassbowl_server.repositories.draws import RoundRepository
from glassbowl_server.repositories.entries import EntryRepository
from glassbowl_server.repositories.event_rows import has_owner
from glassbowl_server.repositories.logos import LogoRepository
from glassbowl_server.rules import plans
from glassbowl_server.services.entries import PRIVATE_DELETED

PUBLIC_PREFIX = "/public/events"
FROZEN = "entries.frozen"


def logo_url(event_id: uuid.UUID, digest: bytes) -> str:
    """Where anyone can load the logo: a new logo is a new URL, so each is cached for good."""
    return f"{PUBLIC_PREFIX}/{event_id}/logo/{digest.hex()}"


def index_url(event_id: uuid.UUID, version: int) -> str:
    return f"{PUBLIC_PREFIX}/{event_id}/versions/{version}"


ROUND_SETTINGS = (
    "round",
    "prize",
    "winners",
    "batchSize",
    "alternates",
    "priorWinners",
    "liveView",
)
"""What the public index shows of a ``round.configured`` record: the settings only. Anything
else the record holds (who configured it, ``by``) stays in the downloadable bundle."""


def result_url(event_id: uuid.UUID, seq: int) -> str:
    return f"{PUBLIC_PREFIX}/{event_id}/results/{seq}"


@dataclass(frozen=True)
class _PublicLog:
    publication: Publication
    records: dict[int, AuditRecord]


def stable_json(value: Any) -> bytes:
    """The same bytes for the same value, on any server version: sorted keys, no spaces, UTF-8.
    Not the canonical JSON of hashed data, which has no ``null``."""
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def _payload(record: AuditRecord) -> dict[str, Any]:
    return cast(dict[str, Any], record.payload)


def beacon_json(
    commitment: Commitment, records: Mapping[int, AuditRecord], upto: int
) -> dict[str, Any] | None:
    """The beacon a commitment was revealed with, as logged by ``upto``: round, randomness and
    drand's signature, which anyone can check against drand's public key."""
    for seq in commitment.records:
        if seq <= upto and records[seq].type == "draw.reveal":
            reveal = _payload(records[seq])
            return {**reveal["beacon"], "randomness": reveal["event"]["beaconRandomness"]}
    return None


def private_deleted_json(records: Sequence[AuditRecord]) -> dict[str, Any] | None:
    """When the frozen list's names and private columns were deleted early, and why (the owner
    chose to, or deleted their account), from the event's ``entries.frozen`` and
    ``entries.private_deleted`` records. A deletion before the last freeze was of an earlier
    list, and with no freeze there's no list on the record, so neither counts. Who deleted
    (``by``) isn't shown."""
    freezes = [i for i, r in enumerate(records) if r.type == FROZEN]
    if not freezes:
        return None
    deletions = [r for r in records[freezes[-1] :] if r.type == PRIVATE_DELETED]
    if not deletions:
        return None
    return {"at": format_time(deletions[-1].at), "reason": _payload(deletions[-1])["reason"]}


def batch_json(batch: Batch, beacon: dict[str, Any] | None) -> dict[str, Any]:
    """A batch for public views: no pool or sequence, just what was committed and drawn."""
    return {
        "round": batch.round,
        "batch": batch.batch,
        "status": str(batch.status),
        "commitment": dict(batch.commitment),
        "commitmentHash": batch.commitment_hash.hex(),
        "beacon": beacon,
        "winners": batch.winners,
        "replacements": [
            {"entryId": r.entry_id, "replacedBy": r.replaced_by, "reason": r.reason}
            for r in batch.replacements
        ],
        "voidReason": batch.void_reason,
    }


async def require_event(session: AsyncSession, event_id: uuid.UUID) -> Event:
    """The event, for a public view; anyone may ask, so no account or role is checked."""
    event = await session.get(Event, event_id)
    if event is None:
        raise NotFoundError("there's no such event")
    return event


async def publication_of(
    session: AsyncSession, event_id: uuid.UUID, records: Sequence[AuditRecord]
) -> Publication:
    """Which of the event's ``records`` are public, and from when, by its rounds' settings."""
    rounds = await RoundRepository(session, event_id).all()
    rules = {r.number: RoundRule(r.winners, r.live_view) for r in rounds}
    return publish((LogRecord(r.seq, r.type, r.payload) for r in records), rules)


def _status(commitment: Commitment, records: Mapping[int, AuditRecord], upto: int) -> str:
    kinds = {_payload(records[s])["event"]["type"] for s in commitment.records if s <= upto}
    if "void" in kinds:
        return "VOIDED"
    return "REVEALED" if "reveal" in kinds else "COMMITTED"


class LiveService:
    def __init__(
        self,
        session: AsyncSession,
        versions: VersionCache,
        results: ResultCache[bytes],
        replays: Replays,
    ) -> None:
        self.session = session
        self.versions = versions
        self.results = results
        self.replays = replays

    async def version(self, event_id: uuid.UUID) -> int:
        return await self.versions.get_or_read(event_id, lambda: self._read_version(event_id))

    async def _read_version(self, event_id: uuid.UUID) -> int:
        return (await self._log(event_id)).publication.version

    async def index(self, event_id: uuid.UUID, version: int) -> bytes:
        """The public state as of ``version``: round settings and each batch's latest result."""
        log = await self._log(event_id)
        publication = log.publication
        if not 0 <= version <= publication.version:
            raise NotFoundError(f"there's no version {version} yet")
        rounds: dict[int, dict[str, Any]] = {}
        for seq, number in publication.rounds.items():
            if publication.is_public(seq, version):
                settings = _payload(log.records[seq])
                rounds[number] = {k: settings[k] for k in ROUND_SETTINGS if k in settings}
        batches = []
        for commitment in publication.commitments:
            latest = publication.latest_public(commitment, version)
            if latest is None:
                continue
            batches.append(
                {
                    "round": commitment.round,
                    "batch": commitment.batch,
                    "status": _status(commitment, log.records, latest),
                    "result": result_url(event_id, latest),
                }
            )
        body = {
            "event": str(event_id),
            "version": version,
            "rounds": [rounds[n] for n in sorted(rounds)],
            "batches": batches,
        }
        return stable_json(body)

    async def about(self, event_id: uuid.UUID) -> dict[str, Any]:
        """What the audit page says about the event: its name, day and organiser (all shown
        publicly, as the organiser was told when entering them), the frozen list's size,
        fingerprint and when it was locked in, whether its names were deleted early, whether
        it's closed (its owner deleted their account, so nobody can draw again), and whether the
        closure was logged (``released``: nothing is held back for its live-off rounds; events
        closed before ``event.closed`` existed keep theirs held). One row, its owner and a few
        records: cheap, and cached briefly by the browser and Cloudflare."""
        event = await require_event(self.session, event_id)
        entries = None
        records = await AuditRepository(self.session, event_id).records(
            types=(FROZEN, PRIVATE_DELETED, EVENT_CLOSED)
        )
        frozen = [r for r in records if r.type == FROZEN]
        if frozen and event.frozen_at is not None:
            entries = {
                "count": frozen[-1].payload["count"],
                "poolRoot": frozen[-1].payload["poolRoot"],
                "frozenAt": format_time(event.frozen_at),
            }
        shows_logo = plans.event_limits(event).logo
        digest = await LogoRepository(self.session, event_id).digest() if shows_logo else None
        return {
            "event": str(event_id),
            "name": event.name,
            "date": event.date.isoformat() if event.date else None,
            "timeZone": event.time_zone,
            "organiser": event.organiser,
            "entries": entries,
            "privateDeleted": private_deleted_json(records),
            "closed": not await has_owner(self.session, event_id),
            "released": any(r.type == EVENT_CLOSED for r in records),
            # The presenter shows the organiser's logo on a paid plan, else the Glassbowl badge.
            "logo": logo_url(event_id, digest) if digest else None,
            "badge": not shows_logo,
        }

    async def result(self, event_id: uuid.UUID, seq: int) -> bytes:
        """The batch a draw record is about, as it stood once that record was logged."""
        cached = self.results.get((event_id, seq))
        if cached is not None:
            return cached
        return await self.results.flights.run(
            (event_id, seq), lambda: self._render_result(event_id, seq)
        )

    async def _render_result(self, event_id: uuid.UUID, seq: int) -> bytes:
        log = await self._log(event_id)
        commitment = log.publication.about.get(seq)
        if commitment is None or not log.publication.is_public(seq):
            raise NotFoundError(f"there's no public result {seq}")
        events = [
            _payload(r)["event"]
            for s, r in log.records.items()
            if s <= seq and r.type.startswith(DRAW_PREFIX)
        ]
        entries = EntryRepository(self.session, event_id)
        batches = await self.replays.batches(event_id, events, entries.for_replay)
        beacon = beacon_json(commitment, log.records, seq)
        body = stable_json(
            {"event": str(event_id), "seq": seq, **batch_json(batches[commitment.index], beacon)}
        )
        self.results.put((event_id, seq), body)
        return body

    async def _log(self, event_id: uuid.UUID) -> _PublicLog:
        await require_event(self.session, event_id)
        audit = AuditRepository(self.session, event_id)
        records = await audit.records(
            types=(ROUND_CONFIGURED, EVENT_CLOSED), prefixes=(DRAW_PREFIX,)
        )
        publication = await publication_of(self.session, event_id, records)
        return _PublicLog(publication, {r.seq: r for r in records})


async def stream_records(
    sessionmaker: async_sessionmaker[AsyncSession],
    broker: Broker,
    event_id: uuid.UUID,
    after: int | None,
) -> AsyncGenerator[AuditRecord]:
    """The event's audit records after seq ``after`` (from now, if ``None``), in order, as they
    are committed. Ends if the LISTEN connection drops; the client resumes from its last seq.

    Each read uses a short session of its own, so an idle stream holds no database connection
    from the pool (the LISTEN connection is the broker's)."""
    async with broker.subscribe(event_id) as queue:  # before reading, so nothing slips past
        if after is None:
            async with sessionmaker() as session:
                head = await AuditRepository(session, event_id).head()
            after = head.seq if head else 0
        while True:
            async with sessionmaker() as session:
                records = await AuditRepository(session, event_id).records(after=after)
            for record in records:
                yield record
                after = record.seq
            if await queue.get() is None:
                return
            while not queue.empty():  # several notifications, one read
                if queue.get_nowait() is None:
                    return
