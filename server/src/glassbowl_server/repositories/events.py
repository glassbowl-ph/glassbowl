"""Events and their members, always seen through one account.

``EventRepository`` is bound to the signed-in account when it's built, and every query it runs
joins on that account's memberships. Another tenant's event behaves as if it doesn't exist: reads
return nothing and writes change nothing. There is deliberately no unscoped way in.
"""

import datetime as dt
import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import ScalarSelect, Select, delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from glassbowl_server.models import Account, Entry, Event, EventMember, Plan, Role, Round
from glassbowl_server.repositories.logos import logo_digest
from glassbowl_server.repositories.retention import last_record_at
from glassbowl_server.rules import plans, retention


@dataclass(frozen=True)
class EventDetails:
    """What an event says about itself besides its name; each may be unset."""

    date: dt.date | None = None
    time_zone: str | None = None
    organiser: str | None = None


@dataclass(frozen=True)
class EventView:
    """An event with the caller's role on it."""

    event: Event
    role: Role
    last_record_at: datetime | None = None
    """When its last audit record was logged, for when its private columns fall due."""
    logo_digest: bytes | None = None
    """Its logo's digest, if it has one."""
    entry_count: int = 0
    """How many entries its list has (the events list shows it)."""
    round_count: int = 0
    """How many rounds it has."""


def _entry_count() -> ScalarSelect[int]:
    """The event's entries, per event row: a count over the entries' primary key."""
    return (
        select(func.count()).select_from(Entry).where(Entry.event_id == Event.id).scalar_subquery()
    )


def _round_count() -> ScalarSelect[int]:
    return (
        select(func.count()).select_from(Round).where(Round.event_id == Event.id).scalar_subquery()
    )


@dataclass(frozen=True)
class Member:
    account_id: uuid.UUID
    email: str
    role: Role
    signed_in: bool = True
    """Whether the account has used a sign-in link yet; an invited operator may not have."""
    invite_email_failed: bool = False
    """Whether the latest invite email to this operator failed to send."""


class EventRepository:
    def __init__(self, session: AsyncSession, account_id: uuid.UUID) -> None:
        self.session = session
        self.account_id = account_id

    def _mine(self) -> Select[Event, Role, datetime | None, bytes | None, int, int]:
        return (
            select(
                Event,
                EventMember.role,
                last_record_at(),
                logo_digest(),
                _entry_count(),
                _round_count(),
            )
            .join(EventMember, EventMember.event_id == Event.id)
            .where(EventMember.account_id == self.account_id)
        )

    def _my_event_ids(self) -> Select[uuid.UUID]:
        return select(EventMember.event_id).where(EventMember.account_id == self.account_id)

    async def visible(self) -> list[EventView]:
        rows = await self.session.execute(self._mine().order_by(Event.created_at, Event.id))
        return [EventView(*row) for row in rows]

    async def get(self, event_id: uuid.UUID) -> EventView | None:
        row = (await self.session.execute(self._mine().where(Event.id == event_id))).first()
        return EventView(*row) if row else None

    async def create(
        self,
        name: str,
        details: EventDetails | None = None,
        retention_days: int = retention.DEFAULT_DAYS,
        now: datetime | None = None,
    ) -> EventView:
        """A new event, owned by this account, created at ``now`` (the database's time if unset)."""
        details = details or EventDetails()
        event = Event(
            id=uuid.uuid4(),
            name=name,
            date=details.date,
            time_zone=details.time_zone,
            organiser=details.organiser,
            retention_days=retention_days,
        )
        if now is not None:
            event.created_at = now
        self.session.add(event)
        await self.session.flush()
        self.session.add(
            EventMember(event_id=event.id, account_id=self.account_id, role=Role.OWNER)
        )
        await self.session.flush()
        return EventView(event, Role.OWNER)

    async def update(self, event_id: uuid.UUID, values: dict[str, object]) -> bool:
        """Set the given columns (name, date, time_zone, organiser, retention_days) of one of this
        account's events."""
        result = await self.session.execute(
            update(Event)
            .where(Event.id == event_id, Event.id.in_(self._my_event_ids()))
            .values(**values)
            .returning(Event.id)
        )
        return result.scalar_one_or_none() is not None

    async def free_events_started_since(self, since: datetime) -> list[datetime]:
        """When this account started each of its own free events after ``since``, oldest first.

        Locks the account's row first (``lock_account``), so two events started at once are
        counted one at a time."""
        await self.lock_account()
        query = (
            select(Event.created_at)
            .join(EventMember, EventMember.event_id == Event.id)
            .where(
                EventMember.account_id == self.account_id,
                EventMember.role == Role.OWNER,
                Event.plan == Plan.FREE,
                Event.created_at > since,
            )
            .order_by(Event.created_at)
        )
        return list(await self.session.scalars(query))

    async def lock_account(self) -> None:
        """Lock this account's row until the transaction ends. ``FOR NO KEY UPDATE``, so its
        sign-ins and invitations don't wait."""
        await self.session.execute(
            select(Account.id).where(Account.id == self.account_id).with_for_update(key_share=True)
        )

    def _owner_of(self, event_id: uuid.UUID) -> ScalarSelect[uuid.UUID]:
        """The owner's account of one of this account's events (this account, or the owner it
        operates for)."""
        return (
            select(EventMember.account_id)
            .where(
                EventMember.event_id == event_id,
                EventMember.role == Role.OWNER,
                EventMember.event_id.in_(self._my_event_ids()),
            )
            .correlate(None)
            .scalar_subquery()
        )

    async def lock_owner(self, event_id: uuid.UUID) -> None:
        """``lock_account`` for the owner of one of this account's events, which an operator
        locking its list takes too. Nothing is locked for an event this account can't see."""
        await self.session.execute(
            select(Account.id)
            .where(Account.id == self._owner_of(event_id))
            .with_for_update(key_share=True)
        )

    async def live_free_events(
        self, now: datetime, other_than: uuid.UUID | None = None
    ) -> list[plans.LiveEvent]:
        """The free events that are live at ``now``, soonest to end first, of their owner: with
        ``other_than``, that event's owner, leaving it out (none if this account can't see it);
        without, this account. Call ``lock_owner`` first when the answer decides a freeze, so two
        of the owner's freezes check this one at a time."""
        owner = self.account_id if other_than is None else self._owner_of(other_than)
        query = (
            select(Event.name, Event.live_until)
            .join(EventMember, EventMember.event_id == Event.id)
            .where(
                EventMember.account_id == owner,
                EventMember.role == Role.OWNER,
                Event.plan == Plan.FREE,
                Event.live_until > now,
            )
            .order_by(Event.live_until, Event.name)
        )
        if other_than is not None:
            query = query.where(Event.id != other_than)
        rows = await self.session.execute(query)
        return [plans.LiveEvent(name, until) for name, until in rows if until is not None]

    async def operator_count(self, event_id: uuid.UUID) -> int:
        query = select(func.count()).where(
            EventMember.event_id == event_id,
            EventMember.role == Role.OPERATOR,
            EventMember.event_id.in_(self._my_event_ids()),
        )
        return int(await self.session.scalar(query) or 0)

    def _members(self, event_id: uuid.UUID) -> Select[uuid.UUID, str, Role, bool, bool]:
        return (
            select(
                EventMember.account_id,
                Account.email,
                EventMember.role,
                Account.verified_at.is_not(None),
                EventMember.invite_email_failed,
            )
            .join(Account, Account.id == EventMember.account_id)
            .where(EventMember.event_id == event_id, EventMember.event_id.in_(self._my_event_ids()))
        )

    async def members(self, event_id: uuid.UUID) -> list[Member]:
        query = self._members(event_id).order_by(EventMember.created_at, Account.email)
        return [Member(*row) for row in await self.session.execute(query)]

    async def member(self, event_id: uuid.UUID, account_id: uuid.UUID) -> Member | None:
        query = self._members(event_id).where(EventMember.account_id == account_id)
        row = (await self.session.execute(query)).first()
        return Member(*row) if row else None

    async def set_invite_email_failed(
        self, event_id: uuid.UUID, account_id: uuid.UUID, failed: bool
    ) -> None:
        await self.session.execute(
            update(EventMember)
            .where(
                EventMember.event_id == event_id,
                EventMember.account_id == account_id,
                EventMember.event_id.in_(self._my_event_ids()),
            )
            .values(invite_email_failed=failed)
        )

    async def remove_member(self, event_id: uuid.UUID, account_id: uuid.UUID, role: Role) -> bool:
        """Take ``account_id`` off one of this account's events if it has ``role`` there. False
        if the event isn't visible or the account isn't on it in that role."""
        result = await self.session.execute(
            delete(EventMember)
            .where(
                EventMember.event_id == event_id,
                EventMember.account_id == account_id,
                EventMember.role == role,
                EventMember.event_id.in_(self._my_event_ids()),
            )
            .returning(EventMember.account_id)
        )
        return result.scalar_one_or_none() is not None

    async def add_member(self, event_id: uuid.UUID, account_id: uuid.UUID, role: Role) -> bool:
        """Add ``account_id`` to one of this account's events. False if the event isn't visible
        or the account is already on it (also when a concurrent request just added it)."""
        if await self.get(event_id) is None:
            return False
        result = await self.session.execute(
            insert(EventMember)
            .values(event_id=event_id, account_id=account_id, role=role)
            .on_conflict_do_nothing()
            .returning(EventMember.account_id)
        )
        return result.scalar_one_or_none() is not None
