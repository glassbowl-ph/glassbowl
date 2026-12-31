"""Importing an event's entry list and freezing it."""

import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy.ext.asyncio import AsyncSession

from glassbowl_draw.canonical import CanonicalValue
from glassbowl_server.clock import Clock
from glassbowl_server.cpu import in_process
from glassbowl_server.entries import parsing, preparing
from glassbowl_server.entries.parsing import SourceFormat
from glassbowl_server.entries.preparing import ColumnChoice, Inspection, Prepared
from glassbowl_server.errors import ConflictError
from glassbowl_server.models import Entry
from glassbowl_server.repositories.draws import RoundRepository
from glassbowl_server.repositories.entries import EntryRepository
from glassbowl_server.repositories.retention import RetentionRepository
from glassbowl_server.rules import plans
from glassbowl_server.rules.rounds import RoundSize, check_fit
from glassbowl_server.services.events import EventService
from glassbowl_server.services.permissions import Action


@dataclass(frozen=True)
class ImportSummary:
    format: SourceFormat
    count: int
    auto_ids: bool


@dataclass(frozen=True)
class Freeze:
    count: int
    pool_root: bytes


PRIVATE_DELETED = "entries.private_deleted"
# Why a list's private columns were deleted before their retention period ended.
DELETED_BY_OWNER = "owner"
DELETED_WITH_ACCOUNT = "account deleted"


@dataclass(frozen=True)
class EntryPage:
    total: int
    frozen: bool
    entries: list[Entry]


class EntryService:
    def __init__(self, session: AsyncSession, events: EventService, clock: Clock) -> None:
        self.session = session
        self.events = events
        self.clock = clock

    def _entries(self, event_id: uuid.UUID) -> EntryRepository:
        return EntryRepository(self.session, event_id)

    async def inspect(
        self, event_id: uuid.UUID, filename: str, data: bytes, sheet: str | None
    ) -> Inspection:
        """Read an upload without storing anything."""
        await self.events.authorize(event_id, Action.MANAGE_ENTRIES)
        return await in_process(preparing.inspect, parsing.format_for(filename), data, sheet)

    async def import_file(
        self,
        event_id: uuid.UUID,
        filename: str,
        data: bytes,
        choice: ColumnChoice,
    ) -> ImportSummary:
        await self.events.authorize(event_id, Action.MANAGE_ENTRIES)
        source = parsing.format_for(filename)
        prepared = await in_process(preparing.prepare_file, source, data, choice)
        return await self._replace(event_id, source, prepared)

    async def import_paste(self, event_id: uuid.UUID, text: str) -> ImportSummary:
        view = await self.events.authorize(event_id, Action.MANAGE_ENTRIES)
        limit = plans.event_limits(view.event).entries
        prepared = await in_process(preparing.prepare_paste, text, limit)
        return await self._replace(event_id, SourceFormat.PASTE, prepared)

    async def _replace(
        self, event_id: uuid.UUID, source: SourceFormat, prepared: Prepared
    ) -> ImportSummary:
        repository = self._entries(event_id)
        event = (await self.events.lock_for(event_id, Action.MANAGE_ENTRIES)).event
        if event.frozen_at is not None:
            raise ConflictError("the entry list is frozen and can't be replaced")
        await repository.replace(prepared.entries, prepared.private_hashes)
        count = len(prepared.entries)
        payload: dict[str, CanonicalValue] = {
            "source": source.value,
            "count": count,
            "autoIds": prepared.auto_ids,
            "by": self.events.actor_id,
        }
        await self.events.audit(event_id).append("entries.imported", payload, self.clock())
        await self.session.commit()
        return ImportSummary(source, count, prepared.auto_ids)

    async def page(
        self, event_id: uuid.UUID, offset: int, limit: int, search: str | None = None
    ) -> EntryPage:
        """A page of the list in order; with ``search``, of the entries whose ID or label
        contains it, and ``total`` counts only those."""
        view = await self.events.authorize(event_id, Action.VIEW)
        repository = self._entries(event_id)
        total = await repository.count(search)
        entries = await repository.page(offset, limit, search)
        return EntryPage(total, view.event.frozen_at is not None, entries)

    async def id_to_row(self, event_id: uuid.UUID) -> list[Entry]:
        """Every entry in list order, for the organiser to tell entrants their IDs."""
        await self.events.authorize(event_id, Action.MANAGE_ENTRIES)
        return await self._entries(event_id).all()

    async def delete_private(self, event_id: uuid.UUID) -> int:
        """Delete the list's private columns now, as the retention sweep would later: an owner
        honouring an entrant's request to be erased, say. IDs, private hashes and the public
        record stay, so every draw still verifies. Returns how many entries had any."""
        event = (await self.events.authorize_locked(event_id, Action.DELETE_PRIVATE)).event
        if event.private_deleted_at is not None:
            raise ConflictError("this list's private columns are already deleted")
        if not await self._entries(event_id).count():
            raise ConflictError("there's no entry list to delete")
        entries = await delete_private_columns(
            self.session, self.events, event_id, self.clock(), DELETED_BY_OWNER
        )
        await self.session.commit()
        return entries

    async def freeze(self, event_id: uuid.UUID) -> Freeze:
        """Fix the list's IDs and order for good, and log its Merkle root."""
        await self.events.authorize(event_id, Action.LOCK_LIST)
        self.events.require_verified()
        repository = self._entries(event_id)
        # The owner's account first, then the event: two of the owner's free events going live
        # at once take turns, so they can't both take the last live slot. The owner's, also when
        # an operator locks: the slots are the owner's.
        now = self.clock()
        others_live = await self.events.other_live_free_events(event_id, now)
        event = (await self.events.lock_for(event_id, Action.LOCK_LIST)).event
        if event.frozen_at is not None:
            raise ConflictError("the entry list is already frozen")
        if event.private_deleted_at is not None:
            # Its names are gone (retention, or the owner): a draw would show bare IDs.
            raise ConflictError(
                "this list's private columns were deleted; import the list again to lock it in"
            )
        entries = await repository.for_replay()  # IDs and hashes only, not 20,000 ORM objects
        if not entries:
            raise ConflictError("there are no entries to freeze; import a list first")
        # A free event's refusal for its live events names the owner's other events; it can't
        # reach an operator, as a free event with operators is refused for those first.
        plans.check_freeze(
            event,
            entries=len(entries),
            rounds=await RoundRepository(self.session, event_id).next_number() - 1,
            operators=await self.events.operator_count(event_id),
            others_live=others_live,
        )
        rounds = await RoundRepository(self.session, event_id).all()
        check_fit(len(entries), [RoundSize.of(r) for r in rounds])
        root = await in_process(
            preparing.pool_root, [(e.public_id, e.private_hash) for e in entries]
        )
        await repository.freeze(now, root, plans.live_until(event, now))
        payload: dict[str, CanonicalValue] = {
            "count": len(entries),
            "poolRoot": root.hex(),
            "by": self.events.actor_id,
        }
        await self.events.audit(event_id).append("entries.frozen", payload, now)
        await self.session.commit()
        return Freeze(len(entries), root)


async def delete_private_columns(
    session: AsyncSession, events: EventService, event_id: uuid.UUID, now: datetime, reason: str
) -> int:
    """Clear an event's private columns and record it, in the caller's transaction. Call under
    the event's lock, after ``authorize``. Returns how many entries had any.

    The record names who and why, never what: the columns are gone, and the record is public."""
    entries = await RetentionRepository(session).delete_private(event_id, now)
    payload: dict[str, CanonicalValue] = {
        "count": entries,
        "by": events.actor_id,
        "reason": reason,
    }
    await events.audit(event_id).append(PRIVATE_DELETED, payload, now)
    return entries
