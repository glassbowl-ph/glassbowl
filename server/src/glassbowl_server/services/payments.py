"""Buying an Event Pass: the checkout an owner starts, and the webhook Polar calls when money
moves.

The webhook is idempotent twice over: each delivery is handled once (``handled_webhooks``, by
Polar's ``webhook-id``), and each order is recorded once (``payments``). A delivery's effects and
its "handled" mark commit together, so a failure leaves it for Polar's retry.

What reaches the public audit log: ``payment.received``, ``payment.refunded`` and
``payment.disputed``, with the pass, the amount and the currency only, never card or billing
details.
"""

import logging
import uuid
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta
from enum import StrEnum

from sqlalchemy.ext.asyncio import AsyncSession

from glassbowl_draw.canonical import CanonicalValue
from glassbowl_server.clock import Clock
from glassbowl_server.errors import (
    ConflictError,
    PaymentNotRecordedError,
    PaymentsUnavailableError,
)
from glassbowl_server.integrations.payments import (
    CheckoutRequest,
    CheckoutStatus,
    DisputeOpened,
    OrderPaid,
    OrderRefunded,
    PaymentGateway,
    WebhookDelivery,
)
from glassbowl_server.live.caches import SingleFlight
from glassbowl_server.models import Event, OpenCheckout, Payment, Plan
from glassbowl_server.repositories.audit import AuditRepository
from glassbowl_server.repositories.entries import EntryRepository
from glassbowl_server.repositories.event_rows import lock_event, lock_event_if_exists
from glassbowl_server.repositories.events import EventView
from glassbowl_server.repositories.payments import PaymentRepository
from glassbowl_server.rules import plans
from glassbowl_server.services.events import EventService
from glassbowl_server.services.permissions import Action
from glassbowl_server.services.plans import PlanService

logger = logging.getLogger(__name__)


REUSE_MARGIN = timedelta(minutes=5)
"""An open checkout closer than this to expiring isn't handed out again."""
CHECKOUT_STATUS_TTL = timedelta(seconds=30)
"""How long Polar's answer about a checkout is believed before it's asked again."""


class PassCheckoutStatus(StrEnum):
    """Where an event's pending Event Pass checkout stands, as the event read reports it."""

    OPEN = "open"
    """Started, not paid: the organiser may still be on Polar's page."""
    PAID = "paid"
    """Paid in Polar, and the order's webhook hasn't landed yet: the pass is on its way."""


_PASS_CHECKOUT = {
    CheckoutStatus.OPEN: PassCheckoutStatus.OPEN,
    CheckoutStatus.PAID: PassCheckoutStatus.PAID,
}
"""A dead checkout isn't pending: it has no entry."""


class CheckoutStatusCache:
    """Polar's answer about each checkout, held for ``CHECKOUT_STATUS_TTL``, so everyone with a
    pending event open costs at most one Polar read per checkout per 30 seconds. In memory, one
    per app: nothing refreshes it, and a restart only means asking once more. Expired answers
    are dropped whenever one is stored."""

    def __init__(self, clock: Clock) -> None:
        self.clock = clock
        self._statuses: dict[str, tuple[datetime, CheckoutStatus]] = {}
        self._flights: SingleFlight[CheckoutStatus] = SingleFlight()

    async def get_or_read(
        self, checkout_id: str, read: Callable[[], Awaitable[CheckoutStatus]]
    ) -> CheckoutStatus:
        """The held status, or ``read()``'s, shared by every caller that asks meanwhile. A read
        that fails isn't held."""
        held = self._statuses.get(checkout_id)
        if held is not None and held[0] > self.clock():
            return held[1]

        async def read_and_hold() -> CheckoutStatus:
            status = await read()
            now = self.clock()
            self._statuses = {k: v for k, v in self._statuses.items() if v[0] > now}
            self._statuses[checkout_id] = (now + CHECKOUT_STATUS_TTL, status)
            return status

        return await self._flights.run(checkout_id, read_and_hold)


class CheckoutService:
    def __init__(  # noqa: PLR0913 - its collaborators, bound by FastAPI
        self,
        session: AsyncSession,
        events: EventService,
        gateway: PaymentGateway,
        app_url: str,
        clock: Clock,
        *,
        statuses: CheckoutStatusCache,
    ) -> None:
        self.session = session
        self.events = events
        self.gateway = gateway
        self.app_url = app_url
        self.clock = clock
        self.statuses = statuses

    async def start(self, event_id: uuid.UUID, step: str = "check") -> str:
        """The URL of Polar's payment page for this event's Event Pass. Owners only, before the
        list is locked in, and only while the pass would cover the list: over that, the error
        says it's the largest plan for now. While an earlier checkout is still live (another
        tab, a reload), it's that one again, so the pass isn't paid for twice. Polar sends the
        organiser back to the setup ``step`` they bought it from."""
        payments = PaymentRepository(self.session)
        # Locked so two tabs take turns: the second finds the first's checkout.
        event = (await self.events.authorize_locked(event_id, Action.BUY_PASS)).event
        if event.frozen_at is not None:
            raise ConflictError("the list is locked in: the event's plan can't change any more")
        if event.plan != Plan.FREE:
            raise ConflictError("this event already has a paid plan")
        plans.check_pass_covers(await EntryRepository(self.session, event_id).count())
        open_ = await payments.open_checkout(event_id)
        if open_ is not None and await self._reusable(open_, payments):
            return open_.url
        back = f"{self.app_url}/events/{event_id}/setup/{step}"
        request = CheckoutRequest(
            event_id=event_id,
            success_url=f"{back}?checkout=done",
            return_url=f"{back}?checkout=cancelled",
            customer_email=self.events.account.email,
        )
        checkout = await self.gateway.create_checkout(request)
        await payments.keep_open_checkout(event_id, checkout)
        await self.session.commit()
        return checkout.url

    async def pass_checkout(self, view: EventView) -> PassCheckoutStatus | None:
        """Where the event's Event Pass checkout stands, while one is pending: a Free event not
        locked in, with a checkout whose order isn't recorded and that Polar doesn't call dead.
        ``None`` otherwise, and when Polar can't be reached, so an outage never breaks the event
        read. Polar is asked through the cache, and only here: nothing asks on a timer."""
        event = view.event
        if event.plan != Plan.FREE or event.frozen_at is not None:
            return None
        payments = PaymentRepository(self.session)
        open_ = await payments.open_checkout(event.id)
        if open_ is None or await payments.checkout_paid(open_.checkout_id):
            return None
        checkout_id = open_.checkout_id
        try:
            status = await self.statuses.get_or_read(
                checkout_id, lambda: self.gateway.checkout_status(checkout_id)
            )
        except PaymentsUnavailableError:
            return None  # the gateway logged why
        return _PASS_CHECKOUT.get(status)

    async def _reusable(self, open_: OpenCheckout, payments: PaymentRepository) -> bool:
        """Whether the event's last checkout can still take this payment: not about to expire,
        not dead in Polar, and not already paid. One whose order we've recorded is spent even
        though Polar still calls it succeeded: the event is free again only because that payment
        was refunded or didn't apply, and its page can't take another. Polar is asked afresh,
        not through the cache: a stale "open" would send the organiser to a dead page."""
        return (
            open_.expires_at > self.clock() + REUSE_MARGIN
            and not await payments.checkout_paid(open_.checkout_id)
            and await self.gateway.checkout_status(open_.checkout_id) is not CheckoutStatus.DEAD
        )


class PaymentWebhooks:
    def __init__(self, session: AsyncSession, clock: Clock, gateway: PaymentGateway) -> None:
        self.session = session
        self.clock = clock
        self.gateway = gateway
        self.payments = PaymentRepository(session)

    async def handle(self, delivery: WebhookDelivery) -> None:
        """Act on one verified Polar delivery: ``order.paid``, ``order.refunded`` and
        ``dispute.created``. Other types are ignored.

        Not followed yet: ``dispute.updated`` (won or lost). Rare, and handled by hand in Polar's
        dashboard for now."""
        event = delivery.event
        if event is None:
            return
        if not await self.payments.first_delivery(delivery.id, delivery.type):
            return
        match event:
            case OrderPaid():
                await self._paid(event)
            case OrderRefunded():
                await self._refunded(event)
            case DisputeOpened():
                await self._disputed(event)
        await self.session.commit()

    async def _paid(self, order: OrderPaid) -> None:
        if order.event_id is None:
            logger.info("Order %s isn't an Event Pass; ignored", order.order_id)
            return
        event = await lock_event_if_exists(self.session, order.event_id)
        if event is None:
            logger.error("Order %s names no known event %s", order.order_id, order.event_id)
            return
        applies = event.frozen_at is None and event.plan == Plan.FREE
        payment = Payment(
            order_id=order.order_id,
            event_id=event.id,
            checkout_id=order.checkout_id,
            amount=order.amount,
            currency=order.currency,
            applied=applies,
        )
        if not await self.payments.add(payment):
            return  # the same order in a second delivery
        await self._log(
            event,
            "payment.received",
            {
                "plan": Plan.PASS.value,
                "amount": payment.amount,
                "currency": payment.currency,
                "applied": applies,
            },
        )
        if applies:
            await PlanService(self.session, self.clock).switch(event.id, Plan.PASS)
        else:
            # Paid twice, or after locking in on the free plan: the money needs to go back.
            logger.error(
                "Order %s paid for event %s, which can't take a pass (plan %s, %s): refund it",
                order.order_id,
                event.id,
                event.plan.value,
                "locked in" if event.frozen_at else "not locked in",
            )

    async def _refunded(self, refund: OrderRefunded) -> None:
        found = await self._payment(refund.order_id)
        if found is None:
            self._unrecorded(refund.order_id, is_event_pass=refund.is_event_pass)
            return
        event, payment = found
        before = payment.refunded
        refunded = payment.amount if refund.full else min(refund.refunded, payment.amount)
        if refunded <= before:
            return  # an older refund event arriving late
        await self.payments.set_refunded(payment.order_id, refunded)
        full = refunded == payment.amount
        await self._log(
            event,
            "payment.refunded",
            {"amount": refunded - before, "currency": refund.currency, "full": full},
        )
        # Back to Free only for the payment that bought the pass (not one logged unapplied,
        # say beside a granted plan), before the freeze (the plan is bound after it), and when
        # no other payment still covers the event.
        if (
            full
            and payment.applied
            and event.frozen_at is None
            and event.plan == Plan.PASS
            and await self.payments.unrefunded(event.id) == 0
        ):
            await PlanService(self.session, self.clock).switch(event.id, Plan.FREE)

    async def _disputed(self, dispute: DisputeOpened) -> None:
        found = await self._payment(dispute.order_id)
        if found is None:
            # A dispute doesn't carry the order's metadata: Polar is asked.
            is_event_pass = await self.gateway.is_event_pass(dispute.order_id)
            self._unrecorded(dispute.order_id, is_event_pass=is_event_pass)
            return
        event, _ = found
        await self._log(
            event, "payment.disputed", {"amount": dispute.amount, "currency": dispute.currency}
        )

    async def _payment(self, order_id: str) -> tuple[Event, Payment] | None:
        """The recorded payment for an order, and its event, both locked (the event first), or
        ``None`` if there is none."""
        payment = await self.payments.get(order_id)
        if payment is None:
            return None
        event = await lock_event(self.session, payment.event_id)  # the foreign key keeps it
        return event, await self.payments.lock(order_id)

    @staticmethod
    def _unrecorded(order_id: str, *, is_event_pass: bool) -> None:
        """A refund or dispute for an order with no payment recorded: refused if it's an Event
        Pass (Polar doesn't promise to deliver in order), so Polar retries it after the
        payment; otherwise ignored."""
        if is_event_pass:
            raise PaymentNotRecordedError(
                f"the Event Pass order {order_id} isn't recorded yet; retry later"
            )
        logger.info("Order %s isn't an Event Pass; ignored", order_id)

    async def _log(self, event: Event, type_: str, payload: dict[str, CanonicalValue]) -> None:
        await AuditRepository(self.session, event.id).append(type_, payload, self.clock())
