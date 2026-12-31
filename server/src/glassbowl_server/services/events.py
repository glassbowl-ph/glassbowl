"""Events and their members, with the role checks."""

import logging
import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy.ext.asyncio import AsyncSession

from glassbowl_draw.canonical import CanonicalValue
from glassbowl_server.audit.chain import GENESIS_HASH, Head
from glassbowl_server.clock import Clock
from glassbowl_server.errors import (
    ConflictError,
    EmailUnavailableError,
    EmailUnverifiedError,
    NotFoundError,
)
from glassbowl_server.integrations import email_templates
from glassbowl_server.integrations.email import EmailSender
from glassbowl_server.models import Account, Plan, Role
from glassbowl_server.rate_limits import Rate, RateLimits, email_key
from glassbowl_server.repositories.accounts import AccountRepository
from glassbowl_server.repositories.audit import AuditRepository
from glassbowl_server.repositories.event_rows import lock_event
from glassbowl_server.repositories.events import (
    EventDetails,
    EventRepository,
    EventView,
    Member,
)
from glassbowl_server.rules import plans, retention
from glassbowl_server.rules.event_dates import check_event_date
from glassbowl_server.services.auth import normalise_email
from glassbowl_server.services.permissions import Action, require

logger = logging.getLogger(__name__)

MEMBER_REMOVED = "member.removed"
"""The record that ends a removed operator's access, and their open stream (``api/live.py``)."""


@dataclass(frozen=True)
class LiveSlots:
    """Free's live events for this account as an owner: the ``cap`` and its free events that are
    live (soonest to end first), so New event and the events list can say when both are taken."""

    cap: int
    others: list[plans.LiveEvent]


@dataclass(frozen=True)
class LiveEvents:
    """Free's live events, as a free event about to be locked sees them: the ``cap``, the
    owner's ``others`` that are live (soonest to end first), and until when this one would be
    live if it were locked now."""

    cap: int
    others: list[plans.LiveEvent]
    would_be_live_until: datetime


class EventService:
    """Everything here acts as ``account``; other tenants' events are simply not found."""

    def __init__(  # noqa: PLR0913, PLR0917 - its collaborators, all injected
        self,
        session: AsyncSession,
        account: Account,
        email: EmailSender,
        app_url: str,
        clock: Clock,
        limits: RateLimits | None = None,
    ) -> None:
        self.session = session
        self.limits = limits
        """The email limits a resent invite counts against; without them, only a failed invite
        can be sent again."""
        self.clock = clock
        self.account = account
        self.email = email
        self.app_url = app_url
        self.events = EventRepository(session, account.id)
        self.accounts = AccountRepository(session)

    async def authorize(self, event_id: uuid.UUID, action: Action) -> EventView:
        """The event, if the account may do ``action`` on it. 404 if it can't see the event at
        all, 403 if its role doesn't allow the action. Later services start every call here."""
        view = await self.events.get(event_id)
        if view is None:
            raise NotFoundError("no such event")
        require(view.role, action)
        return view

    async def authorize_locked(self, event_id: uuid.UUID, action: Action) -> EventView:
        """``authorize``, then lock the event for a write (``lock_for``): where every change to an
        event starts."""
        await self.authorize(event_id, action)
        return await self.lock_for(event_id, action)

    async def lock_for(self, event_id: uuid.UUID, action: Action) -> EventView:
        """Lock the event for a write, then check again, under the lock, that this account may do
        ``action``. A request that waited for the lock may find its role gone meanwhile (the owner
        deleted their account, or removed this operator), and then must not touch the event.
        Call after ``authorize``, which turns away anyone who can't see the event before they can
        hold its lock. The view's event is the locked row."""
        await lock_event(self.session, event_id)
        return await self.authorize(event_id, action)

    @property
    def actor_id(self) -> str:
        """The acting account's ID as audit records name it (``by``): an ID, never an email,
        since the log becomes public."""
        return str(self.account.id)

    def audit(self, event_id: uuid.UUID) -> AuditRepository:
        """The event's audit chain. Call only after ``authorize``."""
        return AuditRepository(self.session, event_id)

    async def create(
        self,
        name: str,
        details: EventDetails | None = None,
        retention_days: int = retention.DEFAULT_DAYS,
        free_events: Rate = plans.FREE_EVENTS_PER_MONTH,
    ) -> EventView:
        """A new event on the free plan, if the account hasn't reached ``free_events``."""
        details = details or EventDetails()
        now = self.clock()
        check_event_date(details.date, details.time_zone, now)
        started = await self.events.free_events_started_since(now - free_events.per)
        plans.check_free_event_cap(started, now, free_events)
        view = await self.events.create(name, details, retention_days, now)
        payload: dict[str, CanonicalValue] = {"name": name, "owner": str(self.account.id)}
        payload |= {k: v for k, v in _details_payload(details).items() if v}  # only what's set
        await self.audit(view.event.id).append("event.created", payload, self.clock())
        await self.session.commit()
        return await self.authorize(view.event.id, Action.VIEW)  # with its first record

    async def list_mine(self) -> list[EventView]:
        return await self.events.visible()

    async def get(self, event_id: uuid.UUID) -> EventView:
        return await self.authorize(event_id, Action.VIEW)

    async def update(
        self,
        event_id: uuid.UUID,
        name: str | None = None,
        details: EventDetails | None = None,
        changed: frozenset[str] = frozenset(),
        retention_days: int | None = None,
    ) -> EventView:
        """Rename the event and/or change the details named in ``changed`` (``date``,
        ``time_zone``, ``organiser``). Each change is logged: the audit page shows them. A new
        ``retention_days`` isn't: it's about the organiser's data, not the draws. A new date
        can't be in the past; a stored one that has passed stays (``rules/event_dates.py``)."""
        view = await self.authorize_locked(event_id, Action.EDIT_EVENT)
        if retention_days is not None and view.event.private_deleted_at is not None:
            raise ConflictError("the private columns are already deleted")
        details = details or EventDetails()
        if "date" in changed and details.date != view.event.date:
            zone = details.time_zone if "time_zone" in changed else view.event.time_zone
            check_event_date(details.date, zone, self.clock())
        values: dict[str, object] = {field: getattr(details, field) for field in changed}
        if name is not None:
            values["name"] = name
        if retention_days is not None:
            values["retention_days"] = retention_days
        if values:
            await self.events.update(event_id, values)
        now = self.clock()
        if name is not None:
            await self.audit(event_id).append("event.renamed", {"name": name}, now)
        if changed:
            # Cleared details are logged as "": canonical JSON has no null.
            payload = {k: v for k, v in _details_payload(details).items() if k in changed}
            await self.audit(event_id).append("event.details", payload, now)
        await self.session.commit()
        return await self.authorize(event_id, Action.VIEW)

    async def members(self, event_id: uuid.UUID) -> list[Member]:
        await self.authorize(event_id, Action.VIEW)
        return await self.events.members(event_id)

    async def invite_operator(self, event_id: uuid.UUID, email: str) -> Member:
        # Locked, so two invites at once can't both pass the operator limit.
        view = await self.authorize_locked(event_id, Action.INVITE_OPERATORS)
        plans.check_operators(view.event, await self.events.operator_count(event_id))
        email = normalise_email(email)
        invitee = await self.accounts.get_or_create(email)
        if not await self.events.add_member(event_id, invitee.id, Role.OPERATOR):
            raise ConflictError(f"{email} is already on this event")
        # Account IDs, not emails: the audit log is permanent and becomes public.
        payload = {
            "account": str(invitee.id),
            "role": Role.OPERATOR.value,
            "by": self.actor_id,
        }
        await self.audit(event_id).append("member.added", payload, self.clock())
        await self.session.commit()
        await self._send_invite(view, invitee.id, email)
        return await self._member(event_id, invitee.id)

    async def resend_invite(self, event_id: uuid.UUID, account_id: uuid.UUID) -> Member:
        """Send an operator's invite email again: after it failed (one resend per failure), or
        while they haven't signed in, the email lost, say. Resending a delivered invite counts
        against the per-inbox email limit under its own key (``invite:``), so resends can't use
        up the inbox's sign-in emails, which would leave the operator unable to get a code; and
        against everyone's limit, so the button can't flood an inbox or spend the shared quota."""
        view = await self.authorize(event_id, Action.INVITE_OPERATORS)
        member = await self.events.member(event_id, account_id)
        if member is None or member.role is not Role.OPERATOR:
            raise NotFoundError("that account isn't an operator of this event")
        if not member.invite_email_failed:
            if member.signed_in or self.limits is None:
                raise ConflictError(
                    "they've signed in already; they can sign in again with their address"
                    if member.signed_in
                    else "that invite was sent; it can be sent again only if it fails"
                )
            self.limits.sign_in_per_email.hit("invite:" + email_key(member.email))
            self.limits.sign_in_overall.hit("all")
        await self._send_invite(view, account_id, member.email)
        return await self._member(event_id, account_id)

    async def _send_invite(self, view: EventView, account_id: uuid.UUID, email: str) -> None:
        """Email the invite and remember whether it went. The invite stands without it (they can
        sign in anyway); failing the request would only make a retry say "already on this
        event", so People shows the failure and offers Send again instead."""
        invite = email_templates.OperatorInvite(
            email, self.account.email, view.event.name, view.event.id
        )
        try:
            await self.email.send(email_templates.operator_invite(invite, self.app_url))
            failed = False
        except EmailUnavailableError:
            logger.warning("the operator invite email for event %s wasn't sent", view.event.id)
            failed = True
        await self.events.set_invite_email_failed(view.event.id, account_id, failed)
        await self.session.commit()

    async def _member(self, event_id: uuid.UUID, account_id: uuid.UUID) -> Member:
        member = await self.events.member(event_id, account_id)
        if member is None:  # removed meanwhile, from another tab
            raise NotFoundError("that account isn't on this event any more")
        return member

    async def remove_operator(self, event_id: uuid.UUID, account_id: uuid.UUID) -> None:
        """Their access ends with this commit: the next request for the event is 404, and an open
        stream of its records ends at this record (``api/live.py``). The owner isn't an
        operator, so can't be removed this way. No email: the invite said this could happen."""
        # Locked, so a draw or redraw of theirs that's waiting for the lock finds them gone.
        await self.authorize_locked(event_id, Action.REMOVE_OPERATORS)
        if not await self.drop_operator(event_id, account_id):
            raise NotFoundError("that account isn't an operator of this event")
        await self.session.commit()

    async def drop_operator(self, event_id: uuid.UUID, account_id: uuid.UUID) -> bool:
        """Take an operator off an event and log ``member.removed``, by this account. No
        permission check: the caller has made one, or this account is leaving on its own behalf
        (deleting itself). The caller commits. False if they weren't an operator."""
        if not await self.events.remove_member(event_id, account_id, Role.OPERATOR):
            return False
        payload: dict[str, CanonicalValue] = {
            "account": str(account_id),
            "role": Role.OPERATOR.value,
            "by": self.actor_id,
        }
        await self.audit(event_id).append(MEMBER_REMOVED, payload, self.clock())
        return True

    def require_verified(self) -> None:
        """Only an account that has shown it owns its email address may put a list live."""
        if self.account.verified_at is None:
            raise EmailUnverifiedError(
                "confirm your email address first: sign in with the link we email you"
            )

    async def other_live_free_events(
        self, event_id: uuid.UUID, now: datetime
    ) -> list[plans.LiveEvent]:
        """The event owner's other free events that are live, for Free's live event limit. Locks
        the owner's account until the transaction ends, so two of its events can't both pass:
        the owner's, not the caller's, since an operator may lock the list too. Call after
        ``authorize`` and before locking the event, keeping the account-then-event order."""
        await self.events.lock_owner(event_id)
        return await self.events.live_free_events(now, other_than=event_id)

    async def live_events(self, view: EventView) -> LiveEvents | None:
        """Free's live events, for the owner of a free event that isn't locked yet; ``None`` for
        any other event, or anyone else. Read on request only, without the lock."""
        event = view.event
        if view.role is not Role.OWNER or event.plan != Plan.FREE or event.frozen_at is not None:
            return None
        now = self.clock()
        others = await self.events.live_free_events(now, other_than=event.id)
        return LiveEvents(plans.FREE_LIVE_EVENTS, others, plans.live_until(event, now))

    async def live_slots(self) -> LiveSlots:
        """This account's own live free events. Read on request only, without the lock."""
        others = await self.events.live_free_events(self.clock())
        return LiveSlots(plans.FREE_LIVE_EVENTS, others)

    async def operator_count(self, event_id: uuid.UUID) -> int:
        return await self.events.operator_count(event_id)

    async def audit_head(self, event_id: uuid.UUID) -> Head:
        await self.authorize(event_id, Action.VIEW)
        last = await self.audit(event_id).head()
        return Head(last.seq, last.hash) if last else Head(0, GENESIS_HASH)


def _details_payload(details: EventDetails) -> dict[str, CanonicalValue]:
    """The details as they're logged: strings, ``""`` when unset."""
    return {
        "date": details.date.isoformat() if details.date else "",
        "time_zone": details.time_zone or "",
        "organiser": details.organiser or "",
    }
