"""Polar, the merchant of record: checkout sessions for the Event Pass, order lookups and the
webhook's signature check, through Polar's SDK (``polar-sdk``, pinned to API version 2026-10).

Polar sells the pass, so it collects and remits sales taxes and answers disputes. Card details
never reach Glassbowl: the organiser pays on Polar's hosted page, and Polar tells the webhook
(``services/payments.py``) when the order is paid. This module turns the SDK's types into the
few facts the service acts on, so nothing else imports the SDK.
"""

import asyncio
import json
import logging
import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Protocol

import httpx2
from polar import PolarError
from polar.v2026_10 import PolarAsync
from polar.v2026_10.errors import HTTPValidationError, ResourceNotFound
from polar.v2026_10.inputs import CheckoutCreate
from polar.v2026_10.outputs import MetadataOutputType
from polar.v2026_10.webhooks import (
    PolarWebhookError,
    PolarWebhookUnknownTypeError,
    PolarWebhookVerificationError,
    WebhookDisputeCreatedPayload,
    WebhookOrderPaidPayload,
    WebhookOrderRefundedPayload,
    WebhookPayload,
    validate_event,
)

from glassbowl_server.config import PolarServer
from glassbowl_server.errors import InvalidWebhookError, PaymentsUnavailableError
from glassbowl_server.models import Plan

logger = logging.getLogger(__name__)

_TIMEOUT = httpx2.Timeout(10.0, connect=3.0)
_NOT_SET_UP = "payments aren't set up on this server"
_UNREACHABLE = "the payment page couldn't be opened; try again"
_DEAD_ENDS = frozenset({"expired", "failed"})
"""Checkout statuses whose page can't take a payment any more."""
_PAID = frozenset({"confirmed", "succeeded"})
"""Checkout statuses whose payment went through (or is going through) on Polar's side."""


class CheckoutStatus(StrEnum):
    OPEN = "open"
    """The page can still take the payment."""
    PAID = "paid"
    """Paid, or the payment is going through: its order's webhook is on its way."""
    DEAD = "dead"
    """Expired, failed or unknown to Polar: sending the organiser back would be a dead end."""


@dataclass(frozen=True)
class CheckoutRequest:
    event_id: uuid.UUID
    success_url: str
    """Where Polar sends the organiser once they've paid."""
    return_url: str
    """Where the checkout page's back link goes: the organiser didn't pay."""
    customer_email: str | None = None
    """The signed-in owner's email, prefilled on the payment page (they can change it)."""


@dataclass(frozen=True)
class Checkout:
    checkout_id: str
    url: str
    """Polar's hosted payment page, to send the organiser to."""
    expires_at: datetime


class PaymentGateway(Protocol):
    async def create_checkout(self, request: CheckoutRequest) -> Checkout:
        """Create a checkout session for the Event Pass."""
        ...

    async def checkout_status(
        self, checkout_id: str, *, timeout: float | None = None
    ) -> CheckoutStatus:
        """Where the checkout session stands in Polar. A paid one's page still shows the payment
        going through, which beats a second charge while the order's webhook is on its way.
        ``timeout`` (seconds) gives up sooner than the client's own."""
        ...

    async def is_event_pass(self, order_id: str) -> bool:
        """Whether the order came from one of our Event Pass checkouts, for a dispute that
        arrives before its order is recorded."""
        ...


def pass_metadata(event_id: uuid.UUID) -> dict[str, str | int | float | bool]:
    """What an Event Pass checkout carries, and Polar copies onto its order."""
    return {"event_id": str(event_id), "plan": Plan.PASS.value}


def pass_event(metadata: MetadataOutputType) -> uuid.UUID | None:
    """The event an order bought the Event Pass for, or ``None`` if it isn't an Event Pass. The
    plan marker counts too: another product's order may carry the event's ID as well."""
    if metadata.get("plan") != Plan.PASS.value:
        return None
    try:
        return uuid.UUID(str(metadata.get("event_id")))
    except ValueError:
        return None


class PolarGateway:
    """Polar's API through one SDK client, opened on first use and again after ``close``, so one
    app can start more than once."""

    def __init__(self, access_token: str, product: str, server: PolarServer) -> None:
        self.product = product
        self._token = access_token
        self._server = server
        self._polar: PolarAsync | None = None
        self._opening = asyncio.Lock()  # two first requests open one client, not two

    async def create_checkout(self, request: CheckoutRequest) -> Checkout:
        polar = await self._client()
        fields: CheckoutCreate = {
            "products": [self.product],
            "metadata": pass_metadata(request.event_id),
            "success_url": request.success_url,
            "return_url": request.return_url,
        }
        if request.customer_email:
            fields["customer_email"] = request.customer_email
        try:
            try:
                created = await polar.checkouts.create(**fields)
            except HTTPValidationError as refused:
                if "customer_email" not in fields or not _names_field(refused, "customer_email"):
                    raise
                # Polar refuses some addresses we accept (example.com, say): the buyer types
                # theirs on the page instead.
                logger.warning("Polar refused the customer email; checking out without it")
                del fields["customer_email"]
                created = await polar.checkouts.create(**fields)
        except PolarError as error:
            raise _unavailable("create a checkout", error) from error
        return Checkout(created.id, created.url, datetime.fromisoformat(created.expires_at))

    async def checkout_status(
        self, checkout_id: str, *, timeout: float | None = None
    ) -> CheckoutStatus:
        polar = await self._client()
        try:
            found = await polar.checkouts.get(checkout_id, request_timeout=timeout)
        except ResourceNotFound:
            return CheckoutStatus.DEAD
        except PolarError as error:
            raise _unavailable("read a checkout", error) from error
        return _status(found.status)

    async def is_event_pass(self, order_id: str) -> bool:
        polar = await self._client()
        try:
            order = await polar.orders.get(order_id)
        except ResourceNotFound:
            return False  # not this organization's
        except PolarError as error:
            raise _unavailable("read an order", error) from error
        return pass_event(order.metadata) is not None

    async def close(self) -> None:
        if self._polar is not None:
            await self._polar.__aexit__()
            self._polar = None

    async def _client(self) -> PolarAsync:
        async with self._opening:
            if self._polar is None:
                # No event queue: Glassbowl sends Polar no usage events, so nothing runs in
                # the background.
                polar = PolarAsync(
                    self._token, environment=self._server, timeout=_TIMEOUT, event_queue=None
                )
                self._polar = await polar.__aenter__()
            return self._polar


def _status(polar_status: str) -> CheckoutStatus:
    if polar_status in _PAID:
        return CheckoutStatus.PAID
    if polar_status in _DEAD_ENDS:
        return CheckoutStatus.DEAD
    return CheckoutStatus.OPEN


def _names_field(error: HTTPValidationError, field: str) -> bool:
    """Whether Polar's 422 is about ``field`` (its ``loc`` names it), not some other input."""
    return any(field in detail.loc for detail in error.error.detail or [])


def _unavailable(doing: str, error: PolarError) -> PaymentsUnavailableError:
    # The class and status only: Polar's error text can echo what we sent.
    logger.error(
        "Polar failed to %s: %s %s", doing, type(error).__name__, getattr(error, "status_code", "")
    )
    return PaymentsUnavailableError(_UNREACHABLE)


class NoGateway:
    """For a server without Polar settings, such as local development."""

    async def create_checkout(self, request: CheckoutRequest) -> Checkout:
        raise PaymentsUnavailableError(_NOT_SET_UP)

    async def checkout_status(
        self, checkout_id: str, *, timeout: float | None = None
    ) -> CheckoutStatus:
        raise PaymentsUnavailableError(_NOT_SET_UP)

    async def is_event_pass(self, order_id: str) -> bool:
        raise PaymentsUnavailableError(_NOT_SET_UP)


# The webhook's events, as the service sees them. Amounts include tax, in the currency's
# smallest unit (cents for US$).


@dataclass(frozen=True)
class OrderPaid:
    order_id: str
    checkout_id: str | None
    event_id: uuid.UUID | None
    """The event the Event Pass is for; ``None`` for an order that isn't one."""
    amount: int
    currency: str


@dataclass(frozen=True)
class OrderRefunded:
    order_id: str
    is_event_pass: bool
    refunded: int
    """Refunded so far over all the order's refunds, not this one alone."""
    full: bool
    currency: str


@dataclass(frozen=True)
class DisputeOpened:
    order_id: str
    amount: int
    currency: str


type PaymentEvent = OrderPaid | OrderRefunded | DisputeOpened

HANDLED_TYPES = frozenset({"order.paid", "order.refunded", "dispute.created"})
"""The Polar events that become a ``PaymentEvent`` (``_event``), and the only ones the webhook
endpoint subscribes to in Polar's dashboard."""
API_VERSION = "2026-10"
"""The API version the SDK's models are for: the webhook endpoint must send this one."""


@dataclass(frozen=True)
class WebhookDelivery:
    id: str
    """Polar's ``webhook-id``: the same on every retry of one delivery."""
    type: str
    event: PaymentEvent | None
    """``None`` for the types the webhook doesn't act on."""


def verify_webhook(
    payload: bytes, headers: Mapping[str, str], secret: str | None
) -> WebhookDelivery:
    """The delivery in ``payload``, if ``headers`` sign these exact bytes with ``secret`` and it
    is under five minutes old, which stops replays (the SDK checks both, under either of Polar's
    secret formats). Raises ``InvalidWebhookError`` for a forged, altered or stale delivery, and
    for one of the handled types that doesn't load."""
    if not secret:
        raise PaymentsUnavailableError(_NOT_SET_UP)
    try:
        payload.decode()
    except UnicodeDecodeError as error:
        # Before the SDK, which reads the body before the signature and would report this
        # unsigned junk as a payload it can't load.
        raise InvalidWebhookError("the delivery isn't signed by Polar") from error
    lowered = {name.lower(): value for name, value in headers.items()}
    try:
        payload_ = validate_event(payload, lowered, secret)
    except PolarWebhookUnknownTypeError as error:
        # Signed, but a type this SDK version doesn't know: nothing the webhook acts on.
        return WebhookDelivery(lowered["webhook-id"], error.event_type or "", None)
    except PolarWebhookVerificationError as error:
        raise InvalidWebhookError(f"the delivery isn't signed by Polar: {error}") from error
    except PolarWebhookError as error:
        # Signed (the body decodes, so the SDK checked the signature first) but not loadable.
        # Refused, so Polar retries, only if it's a type the webhook acts on: one it ignores
        # mustn't pile up retries, and the SDK loads every type it knows.
        type_, version = _envelope(payload)
        if type_ not in HANDLED_TYPES:
            return WebhookDelivery(lowered["webhook-id"], type_ or "", None)
        hint = "" if version == API_VERSION else f" (API version {version}, not {API_VERSION})"
        raise InvalidWebhookError(f"the {type_} delivery lacks what it needs{hint}") from error
    return WebhookDelivery(lowered["webhook-id"], payload_.type, _event(payload_))


def _envelope(payload: bytes) -> tuple[str | None, str | None]:
    """The delivery's ``type`` and ``api_version``, read without the SDK's models."""
    try:
        found = json.loads(payload)
        type_, version = found.get("type"), found.get("api_version")
    except (ValueError, AttributeError):
        return None, None
    return (
        type_ if isinstance(type_, str) else None,
        version if isinstance(version, str) else None,
    )


def _event(payload: WebhookPayload) -> PaymentEvent | None:
    match payload:
        case WebhookOrderPaidPayload(data=order):
            return OrderPaid(
                order.id,
                order.checkout_id,
                pass_event(order.metadata),
                order.total_amount,
                order.currency,
            )
        case WebhookOrderRefundedPayload(data=order):
            # Polar keeps an order's refunded tax apart from the refunded amount, as it keeps
            # ``tax_amount`` apart from ``net_amount``; together they compare with the total.
            return OrderRefunded(
                order.id,
                pass_event(order.metadata) is not None,
                order.refunded_amount + order.refunded_tax_amount,
                order.status == "refunded",
                order.currency,
            )
        case WebhookDisputeCreatedPayload(data=dispute) if dispute.status != "prevented":
            # A prevented dispute is one Polar refunded to head off: its ``order.refunded``
            # logs it, so it isn't logged as a dispute too.
            return DisputeOpened(
                dispute.order_id, dispute.amount + dispute.tax_amount, dispute.currency
            )
        case _:
            return None
