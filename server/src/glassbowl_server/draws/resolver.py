"""Resolving committed batches once their drand round is published, inside the server process.

Each pass reads the due rows of ``pending_batches``, fetches each beacon, then (holding the event's
lock) checks the row is still there, logs the reveal and deletes the row in one transaction. A
batch is therefore resolved exactly once, whether two resolvers race or the server restarts
between fetching and logging: the row survives until the reveal is committed. If drand stays
unavailable for ``beacon_unavailable_after``, the batch is voided with reason
``BeaconUnavailable`` instead (``BeaconSignatureInvalid`` if relays served only forged beacons)
and the round needs a new commitment.

The resolver queries Postgres only while batches are pending, because Neon's free compute sleeps
only after five minutes without queries. It checks once at startup, which picks up batches left
by a restart or crash, then sleeps until the earliest pending batch is due and retries every
``resolver_interval`` until it's resolved. With nothing pending it waits for :meth:`notify`,
which a commit in this process calls. A commit made by another instance isn't seen until this one
next wakes or restarts; that instance resolves its own commits, and the row lock keeps two
resolvers from finishing the same batch.

No client has to be connected: a venue losing its connection mid-batch changes nothing here.
"""

import asyncio
import contextlib
import logging
import uuid
from datetime import datetime

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from glassbowl_draw.canonical import CanonicalValue
from glassbowl_draw.drand import Beacon, BeaconSignatureInvalidError, DrandError
from glassbowl_draw.raffle import Event, Reveal, Void
from glassbowl_server.clock import Clock
from glassbowl_server.config import Settings
from glassbowl_server.draws.beacons import BeaconSource
from glassbowl_server.draws.log import draw_events, event_json
from glassbowl_server.draws.replays import Replays
from glassbowl_server.memory import log_memory
from glassbowl_server.models import PendingBatch
from glassbowl_server.repositories.audit import AuditRepository
from glassbowl_server.repositories.draws import PendingBatchRepository
from glassbowl_server.repositories.entries import EntryRepository
from glassbowl_server.repositories.event_rows import lock_event

logger = logging.getLogger(__name__)

UNAVAILABLE_REASON = "BeaconUnavailable"
FORGED_REASON = "BeaconSignatureInvalid"
CONCURRENCY = 4
"""Batches resolved at once: one slow relay or event doesn't hold up the others, and the database
pool (5 connections by default) keeps room for requests."""


class Resolver:
    def __init__(
        self,
        sessionmaker: async_sessionmaker[AsyncSession],
        beacons: BeaconSource,
        clock: Clock,
        settings: Settings,
        replays: Replays,
    ) -> None:
        self.sessionmaker = sessionmaker
        self.beacons = beacons
        self.clock = clock
        self.settings = settings
        self.replays = replays
        self._wake = asyncio.Event()
        self._slots = asyncio.Semaphore(CONCURRENCY)

    def notify(self) -> None:
        """A batch was committed: look at ``pending_batches`` again."""
        self._wake.set()

    async def run(self) -> None:
        """Resolve batches as they fall due until cancelled, idle while none are pending."""
        interval = self.settings.draws.resolver_interval.total_seconds()
        while True:
            self._wake.clear()  # before reading, so a commit during the pass isn't missed
            try:
                await self.resolve_due()
                next_due = await self.next_due()
            except Exception:
                logger.exception("resolving due batches failed; trying again")
                next_due = self.clock()
            if next_due is None:
                await self._wake.wait()
                continue
            delay = max(interval, (next_due - self.clock()).total_seconds())
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(self._wake.wait(), delay)

    async def next_due(self) -> datetime | None:
        """When the earliest pending batch falls due, or ``None`` if nothing is pending."""
        async with self.sessionmaker() as session:
            return await PendingBatchRepository(session).next_due()

    async def resolve_due(self) -> int:
        """One pass. Returns how many batches it revealed or voided."""
        async with self.sessionmaker() as session:
            due = await PendingBatchRepository(session).due(self.clock())
        results = await asyncio.gather(*(self._resolve_logged(p) for p in due))
        resolved = sum(results)
        if resolved:
            log_memory(f"revealing or voiding {resolved} batch{'es' if resolved > 1 else ''}")
        return resolved

    async def _resolve_logged(self, pending: PendingBatch) -> bool:
        async with self._slots:
            try:
                return await self._resolve(pending)
            except Exception:
                logger.exception(
                    "resolving round %s batch %s of event %s failed; will retry",
                    pending.round,
                    pending.batch,
                    pending.event_id,
                )
                return False

    async def _resolve(self, pending: PendingBatch) -> bool:
        try:
            beacon = await self.beacons.fetch(pending.beacon_round)
        except DrandError as error:
            forged = isinstance(error, BeaconSignatureInvalidError)
            if forged:
                logger.error("drand round %s: forged beacons: %s", pending.beacon_round, error)
            if self.clock() < pending.due_at + self.settings.draws.beacon_unavailable_after:
                if not forged:
                    logger.warning("drand round %s not available: %s", pending.beacon_round, error)
                return False
            reason = FORGED_REASON if forged else UNAVAILABLE_REASON
            void = Void(pending.round, pending.batch, reason)
            return await self._finish(pending, void, {"event": event_json(void)})
        if beacon.round != pending.beacon_round:
            raise DrandError(f"asked for round {pending.beacon_round}, got {beacon.round}")
        reveal = Reveal(pending.round, pending.batch, beacon.randomness)
        return await self._finish(pending, reveal, self._reveal_payload(reveal, beacon))

    @staticmethod
    def _reveal_payload(reveal: Reveal, beacon: Beacon) -> dict[str, CanonicalValue]:
        # The signature lets anyone check the randomness against drand's key from the log alone.
        proof: dict[str, CanonicalValue] = {
            "round": beacon.round,
            "signature": beacon.signature.hex(),
        }
        return {"event": event_json(reveal), "beacon": proof}

    async def _finish(
        self, seen: PendingBatch, event: Event, payload: dict[str, CanonicalValue]
    ) -> bool:
        event_id: uuid.UUID = seen.event_id
        async with self.sessionmaker() as session:
            entries = EntryRepository(session, event_id)
            await lock_event(session, event_id)
            pending = PendingBatchRepository(session)
            current = await pending.for_event(event_id)
            if current is None or (current.round, current.batch, current.beacon_round) != (
                seen.round,
                seen.batch,
                seen.beacon_round,
            ):
                return False  # another resolver finished it first
            audit = AuditRepository(session, event_id)
            logged = await draw_events(audit)
            # Replaying with the new event checks it against the engine's rules before logging.
            await self.replays.batches(
                event_id, [*logged, event_json(event)], entries.for_replay, keep=False
            )
            kind = "draw.reveal" if isinstance(event, Reveal) else "draw.void"
            await audit.append(kind, payload, self.clock())
            await pending.remove(event_id)
            await session.commit()
        return True
