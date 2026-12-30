"""Reading and appending one event's audit chain.

Only services build this, after they have authorised the caller for the event; the event ID is
therefore already tenant-checked.
"""

import uuid
from collections.abc import Mapping, Sequence
from datetime import datetime

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from glassbowl_draw.canonical import CanonicalValue
from glassbowl_server.audit.chain import GENESIS_HASH, AuditRecord, chain_hash, record_body
from glassbowl_server.db import note_logged
from glassbowl_server.live.broker import CHANNEL, notification
from glassbowl_server.models import AuditEvent, Event


def _record(row: AuditEvent) -> AuditRecord:
    return AuditRecord(
        event_id=row.event_id,
        seq=row.seq,
        type=row.type,
        at=row.at,
        payload=row.payload,
        prev_hash=row.prev_hash,
        hash=row.hash,
    )


class AuditRepository:
    def __init__(self, session: AsyncSession, event_id: uuid.UUID) -> None:
        self.session = session
        self.event_id = event_id

    async def append(
        self, type_: str, payload: Mapping[str, CanonicalValue], at: datetime
    ) -> AuditRecord:
        """Add the next record. Locks the event row first, so appends to one event are serialised
        until the transaction ends; the (event, seq) primary key backs this up.

        The lock is FOR NO KEY UPDATE, not FOR UPDATE: the same transaction may already hold
        FOR KEY SHARE on the row from a foreign-key check (inserting a member, say), and FOR
        UPDATE would conflict with another transaction's KEY SHARE and deadlock.
        """
        await self.session.execute(
            select(Event.id).where(Event.id == self.event_id).with_for_update(key_share=True)
        )
        last = await self.head()
        seq = (last.seq if last else 0) + 1
        prev_hash = last.hash if last else GENESIS_HASH
        hash_ = chain_hash(prev_hash, record_body(self.event_id, seq, type_, at, payload))
        row = AuditEvent(
            event_id=self.event_id,
            seq=seq,
            type=type_,
            at=at,
            payload=dict(payload),
            prev_hash=prev_hash,
            hash=hash_,
        )
        self.session.add(row)
        await self.session.flush()
        # Delivered when the transaction commits, never if it rolls back: live streams wake up,
        # and this process forgets the event's cached public version.
        await self.session.execute(
            select(func.pg_notify(CHANNEL, notification(self.event_id, seq)))
        )
        note_logged(self.session, self.event_id)
        return _record(row)

    async def head(self) -> AuditRecord | None:
        query = (
            select(AuditEvent)
            .where(AuditEvent.event_id == self.event_id)
            .order_by(AuditEvent.seq.desc())
            .limit(1)
        )
        row = (await self.session.scalars(query)).one_or_none()
        return _record(row) if row else None

    async def records(
        self, *, after: int = 0, types: Sequence[str] = (), prefixes: Sequence[str] = ()
    ) -> list[AuditRecord]:
        """Records in order, those after seq ``after``; with ``types`` or ``prefixes``, only
        records of those types or with types starting so."""
        query = (
            select(AuditEvent)
            .where(AuditEvent.event_id == self.event_id, AuditEvent.seq > after)
            .order_by(AuditEvent.seq)
        )
        if types or prefixes:
            query = query.where(
                or_(
                    AuditEvent.type.in_(types),
                    *(AuditEvent.type.startswith(p, autoescape=True) for p in prefixes),
                )
            )
        return [_record(row) for row in await self.session.scalars(query)]
