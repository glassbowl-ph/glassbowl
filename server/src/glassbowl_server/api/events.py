"""Event routes: thin, the service decides what's allowed."""

import datetime as dt
import uuid
import zoneinfo
from datetime import datetime
from functools import cache
from typing import Annotated, Literal

from fastapi import APIRouter, status
from pydantic import AfterValidator, BaseModel, ConfigDict, EmailStr, Field, StringConstraints

from glassbowl_server.api.deps import (
    CheckoutServiceDep,
    DrawServiceDep,
    EventServiceDep,
    SettingsDep,
)
from glassbowl_server.errors import InvalidInputError
from glassbowl_server.models import Plan, Role
from glassbowl_server.repositories.events import EventDetails, EventView, Member
from glassbowl_server.rules import plans, retention
from glassbowl_server.services.events import LiveEvents, LiveSlots
from glassbowl_server.services.live import logo_url
from glassbowl_server.services.payments import PassCheckoutStatus

router = APIRouter(tags=["events"])

EventName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


@cache
def _zones() -> frozenset[str]:
    return frozenset(zoneinfo.available_timezones())  # from the tzdata package if the OS has none


def _known_zone(name: str) -> str:
    if name not in _zones():
        raise ValueError(f"{name!r} isn't a time zone; use an IANA name such as Asia/Manila")
    return name


TimeZone = Annotated[str, AfterValidator(_known_zone)]
Organiser = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
RetentionDays = Annotated[int, Field(ge=0, le=retention.MAX_DAYS, strict=True)]


class EventIn(BaseModel):
    # Unknown fields are refused, not dropped: a plan, say, is never the organiser's to set.
    model_config = ConfigDict(extra="forbid")

    name: EventName
    date: dt.date | None = None
    """The day the event happens, in its time zone."""
    time_zone: TimeZone | None = None
    organiser: Organiser | None = None
    """Who runs the draw, shown publicly on the audit page and in the audit log."""
    retention_days: RetentionDays = retention.DEFAULT_DAYS
    """How many days after the event the entries' private columns are kept."""

    def details(self) -> EventDetails:
        return EventDetails(self.date, self.time_zone, self.organiser)


class EventPatch(BaseModel):
    """Only the fields sent change; send ``null`` to clear a detail. The name can't be cleared."""

    model_config = ConfigDict(extra="forbid")

    name: EventName | None = None
    date: dt.date | None = None
    time_zone: TimeZone | None = None
    organiser: Organiser | None = None
    retention_days: RetentionDays | None = None


class LimitsOut(BaseModel):
    """What the event's plan allows, for the app to show before a limit is hit."""

    entries: int
    rounds: int | None
    """``None``: unlimited."""
    operators: bool
    max_operators: int
    """Operators allowed, invited ones included; 0 when the plan allows none."""
    logo: bool

    @classmethod
    def of(cls, limits: plans.Limits) -> "LimitsOut":
        return cls(
            entries=limits.entries,
            rounds=limits.rounds,
            operators=limits.operators,
            max_operators=limits.max_operators,
            logo=limits.logo,
        )


class LiveEventOut(BaseModel):
    name: str
    live_until: datetime


class LiveSlotsOut(BaseModel):
    """Free's live events of an owner: how many may be live and which are."""

    cap: int
    """How many free events one account may have live at once."""
    others: list[LiveEventOut]
    """The owner's live free events (but the event asked about, if any), soonest to end first."""

    @classmethod
    def of(cls, live: LiveSlots) -> "LiveSlotsOut":
        return cls(cap=live.cap, others=_live_events_out(live.others))


class LiveEventsOut(LiveSlotsOut):
    """Free's live events, for the lock step to say what locking this event would use."""

    would_be_live_until: datetime
    """Until when this event would count as live if it were locked now."""

    @classmethod
    def of_event(cls, live: LiveEvents) -> "LiveEventsOut":
        return cls(
            cap=live.cap,
            others=_live_events_out(live.others),
            would_be_live_until=live.would_be_live_until,
        )


def _live_events_out(events: list[plans.LiveEvent]) -> list[LiveEventOut]:
    return [LiveEventOut(name=e.name, live_until=e.live_until) for e in events]


class PassCheckoutOut(BaseModel):
    status: Literal["open", "paid"]
    """``open``: started on Polar, not paid. ``paid``: paid, and the pass is on its way (the
    order's webhook hasn't landed yet)."""


class EventOut(BaseModel):
    id: uuid.UUID
    name: str
    role: Role
    date: dt.date | None
    time_zone: str | None
    organiser: str | None
    frozen_at: datetime | None
    pool_root: str | None
    """Merkle root of the frozen entry list, lowercase hex."""
    plan: Plan
    limits: LimitsOut
    retention_days: int
    private_deleted_at: datetime | None
    """When the entries' private columns were deleted, or ``None`` while they're kept."""
    logo: str | None
    """Where the presenter window loads the event's logo, relative to the API; shown only while
    the plan allows a logo (``limits.logo``)."""
    private_deletion_due: datetime | None
    """When they fall due for deletion, while they're kept; ``None`` until the event has a date
    or a frozen list. The sweep deletes them within the hour after."""
    entry_count: int
    """How many entries its list has."""
    round_count: int
    """How many rounds it has."""
    finished: bool
    """Whether every round has all its winners drawn and revealed. Worked out for
    ``GET /events`` and ``GET /events/{id}``; other answers say false."""
    live_events: LiveEventsOut | None
    """For the owner of a free event that isn't locked yet: Free's live events. Worked out for
    ``GET /events/{id}``, ``POST /events`` and ``PATCH /events/{id}``; ``None`` otherwise."""
    pass_checkout: PassCheckoutOut | None
    """For a Free event not locked in whose Event Pass checkout is pending (its order isn't
    recorded): where it stands in Polar, asked at most every 30 seconds. ``None`` when there's
    none, it's dead, or Polar can't be reached. Worked out for ``GET /events/{id}`` only."""

    @classmethod
    def of(
        cls,
        view: EventView,
        *,
        finished: bool = False,
        live_events: LiveEvents | None = None,
        pass_checkout: PassCheckoutStatus | None = None,
    ) -> "EventOut":
        event = view.event
        root = event.pool_root.hex() if event.pool_root else None
        return cls(
            id=event.id,
            name=event.name,
            role=view.role,
            date=event.date,
            time_zone=event.time_zone,
            organiser=event.organiser,
            frozen_at=event.frozen_at,
            pool_root=root,
            plan=event.plan,
            limits=LimitsOut.of(plans.event_limits(event)),
            retention_days=event.retention_days,
            private_deleted_at=event.private_deleted_at,
            logo=(
                logo_url(event.id, view.logo_digest)
                if view.logo_digest and plans.event_limits(event).logo
                else None
            ),
            private_deletion_due=(
                None
                if event.private_deleted_at
                else retention.deletion_due(event, view.last_record_at)
            ),
            entry_count=view.entry_count,
            round_count=view.round_count,
            finished=finished,
            live_events=LiveEventsOut.of_event(live_events) if live_events else None,
            pass_checkout=PassCheckoutOut(status=pass_checkout.value) if pass_checkout else None,
        )


class InviteIn(BaseModel):
    email: EmailStr


class MemberOut(BaseModel):
    account_id: uuid.UUID
    email: str
    role: Role
    signed_in: bool
    """Whether they have used a sign-in link yet; an invited operator may not have."""
    invite_email_failed: bool
    """Whether the latest invite email to them failed to send (the invite stands)."""

    @classmethod
    def of(cls, member: Member) -> "MemberOut":
        return cls(
            account_id=member.account_id,
            email=member.email,
            role=member.role,
            signed_in=member.signed_in,
            invite_email_failed=member.invite_email_failed,
        )


@router.post("/events", status_code=status.HTTP_201_CREATED)
async def create_event(body: EventIn, events: EventServiceDep, settings: SettingsDep) -> EventOut:
    created = await events.create(
        body.name, body.details(), body.retention_days, settings.limits.free_events_per_month
    )
    return EventOut.of(created, live_events=await events.live_events(created))


@router.get("/events")
async def list_events(events: EventServiceDep, draws: DrawServiceDep) -> list[EventOut]:
    return [
        EventOut.of(view, finished=await draws.finished(view)) for view in await events.list_mine()
    ]


@router.get("/events/{event_id}")
async def get_event(
    event_id: uuid.UUID,
    events: EventServiceDep,
    draws: DrawServiceDep,
    checkouts: CheckoutServiceDep,
) -> EventOut:
    view = await events.get(event_id)
    return EventOut.of(
        view,
        finished=await draws.finished(view),
        live_events=await events.live_events(view),
        pass_checkout=await checkouts.pass_checkout(view),
    )


@router.patch("/events/{event_id}")
async def update_event(event_id: uuid.UUID, body: EventPatch, events: EventServiceDep) -> EventOut:
    sent = body.model_fields_set
    if "name" in sent and body.name is None:
        raise InvalidInputError("an event needs a name")
    if "retention_days" in sent and body.retention_days is None:
        raise InvalidInputError("say how many days to keep the private columns")
    changed = frozenset(sent & {"date", "time_zone", "organiser"})
    details = EventDetails(body.date, body.time_zone, body.organiser)
    view = await events.update(event_id, body.name, details, changed, body.retention_days)
    return EventOut.of(view, live_events=await events.live_events(view))


@router.get("/events/{event_id}/members")
async def list_members(event_id: uuid.UUID, events: EventServiceDep) -> list[MemberOut]:
    return [MemberOut.of(member) for member in await events.members(event_id)]


@router.post("/events/{event_id}/operators", status_code=status.HTTP_201_CREATED)
async def invite_operator(
    event_id: uuid.UUID, body: InviteIn, events: EventServiceDep
) -> MemberOut:
    return MemberOut.of(await events.invite_operator(event_id, body.email))


@router.post("/events/{event_id}/operators/{account_id}/invite")
async def resend_invite(
    event_id: uuid.UUID, account_id: uuid.UUID, events: EventServiceDep
) -> MemberOut:
    """Send the invite email again; the answer says whether it went this time."""
    return MemberOut.of(await events.resend_invite(event_id, account_id))


@router.delete("/events/{event_id}/operators/{account_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_operator(
    event_id: uuid.UUID, account_id: uuid.UUID, events: EventServiceDep
) -> None:
    await events.remove_operator(event_id, account_id)


class AuditHeadOut(BaseModel):
    seq: int
    hash: str
    """Lowercase hex SHA-256; 64 zeros before the first record."""


@router.get("/events/{event_id}/audit/head")
async def audit_head(event_id: uuid.UUID, events: EventServiceDep) -> AuditHeadOut:
    """The latest audit record's hash, for the audit page and the presenter window to show."""
    head = await events.audit_head(event_id)
    return AuditHeadOut(seq=head.seq, hash=head.hash.hex())
