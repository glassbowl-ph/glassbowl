"""One event's row and its owner, not scoped to an account: locking the row, changing its plan
and whether anyone still owns it.

Callers have already authorised the caller for the event, or act for no account at all (the
payment webhook, the resolver, the retention sweep, the public record).
"""

import uuid

from sqlalchemy import Select, exists, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from glassbowl_server.models import Event, EventMember, Plan, Role


def _locked(event_id: uuid.UUID) -> Select[Event]:
    return (
        select(Event)
        .where(Event.id == event_id)
        .with_for_update(key_share=True)
        .execution_options(populate_existing=True)  # as locked, not as loaded before
    )


async def lock_event(session: AsyncSession, event_id: uuid.UUID) -> Event:
    """The event row, locked FOR NO KEY UPDATE until the transaction ends: imports, the freeze,
    draws, plan changes and audit appends for this event then happen one at a time."""
    return (await session.scalars(_locked(event_id))).one()


async def lock_event_if_exists(session: AsyncSession, event_id: uuid.UUID) -> Event | None:
    """The event row, locked as ``lock_event`` locks it, or ``None`` if there is no such event
    (a Polar order's metadata may name any ID). Lock it before anything references it, so a
    freeze and a payment for the same event wait for each other instead of deadlocking."""
    return (await session.scalars(_locked(event_id))).one_or_none()


async def set_plan(
    session: AsyncSession, event_id: uuid.UUID, plan: Plan, entry_limit: int | None
) -> None:
    await session.execute(
        update(Event).where(Event.id == event_id).values(plan=plan, entry_limit=entry_limit)
    )


async def has_owner(session: AsyncSession, event_id: uuid.UUID) -> bool:
    """Whether someone still owns the event: none does once its owner deletes their account."""
    owned = exists().where(EventMember.event_id == event_id, EventMember.role == Role.OWNER)
    return bool(await session.scalar(select(owned)))
