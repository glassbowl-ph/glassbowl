"""Buying the Event Pass: the checkout an owner starts, and Polar's signed webhook."""

import asyncio
import base64
import time
import uuid
from datetime import timedelta
from typing import Any

import pytest
from app_settings import local_settings
from drawing import audit_records, frozen_event
from fakes import FakeClock, FakeGateway, Outbox, SignIn
from fastapi.testclient import TestClient
from paid import event_with, paid_event, set_plan
from polar_events import (
    PASS_PRICE,
    WEBHOOK_SECRET,
    deliver,
    dispute,
    event_body,
    order,
    pay,
    post,
    refund,
    signed_headers,
)
from sqlalchemy import func, select

from glassbowl_server.api.csrf import SIGNED_PATHS
from glassbowl_server.api.payments import WEBHOOK_PATH
from glassbowl_server.app import create_app
from glassbowl_server.audit.chain import AuditRecord, verify_chain
from glassbowl_server.config import EmailSettings, PolarSettings
from glassbowl_server.db import create_engine, create_sessionmaker
from glassbowl_server.errors import (
    InvalidWebhookError,
    PaymentsUnavailableError,
    PlanLimitExceededError,
)
from glassbowl_server.integrations.payments import (
    CheckoutRequest,
    CheckoutStatus,
    NoGateway,
    OrderPaid,
    PolarGateway,
    WebhookDelivery,
    verify_webhook,
)
from glassbowl_server.models import HandledWebhook, Payment, Plan
from glassbowl_server.repositories.accounts import AccountRepository
from glassbowl_server.repositories.audit import AuditRepository
from glassbowl_server.services.entries import EntryService
from glassbowl_server.services.events import EventService
from glassbowl_server.services.payments import CheckoutStatusCache, PaymentWebhooks

db = pytest.mark.db


def _plan(client: TestClient, event_id: str) -> str:
    plan: str = client.get(f"/events/{event_id}").json()["plan"]
    return plan


def _types(url: str, event_id: str) -> list[str]:
    return [type_ for type_, _ in asyncio.run(audit_records(url, event_id))]


def _pass_checkout(client: TestClient, event_id: str) -> Any:
    return client.get(f"/events/{event_id}").json()["pass_checkout"]


def _payment_records(url: str, event_id: str) -> list[tuple[str, dict[str, Any]]]:
    records = asyncio.run(audit_records(url, event_id))
    return [(t, p) for t, p in records if t.startswith(("payment.", "plan."))]


def _count(url: str, model: type[Payment] | type[HandledWebhook]) -> int:
    async def count() -> int:
        engine = create_engine(url)
        async with create_sessionmaker(engine)() as session:
            found = await session.scalar(select(func.count()).select_from(model))
        await engine.dispose()
        return found or 0

    return asyncio.run(count())


# The webhook's signature check, without a database.


def test_the_webhook_is_the_one_path_exempt_from_the_client_header() -> None:
    assert frozenset({WEBHOOK_PATH}) == SIGNED_PATHS


def test_a_correctly_signed_delivery_is_accepted() -> None:
    event_id = uuid.uuid4()
    body = event_body("order.paid", order(str(event_id)))

    delivery = verify_webhook(body, signed_headers(body, "msg_1"), WEBHOOK_SECRET)

    assert delivery == WebhookDelivery(
        "msg_1", "order.paid", OrderPaid("order-1", "checkout-of-order-1", event_id, 900, "usd")
    )


def test_a_secret_in_polars_older_format_still_verifies() -> None:
    """Endpoints made before September 2026 key the signature with the secret's base64 part."""
    key = b"older endpoint key"
    secret = "whsec_" + base64.b64encode(key).decode()
    body = event_body("order.paid", order(str(uuid.uuid4())))
    headers = signed_headers(body, "msg_1", secret=key.decode())

    assert verify_webhook(body, headers, secret).type == "order.paid"


@pytest.mark.parametrize(
    "case",
    [
        "unsigned",
        "wrong secret",
        "altered body",
        "five minutes old",
        "garbage signature",
        "unsigned junk",
    ],
)
def test_forged_altered_and_replayed_deliveries_are_refused(case: str) -> None:
    body = event_body("order.paid", order(str(uuid.uuid4())))
    headers: dict[str, str] = {
        "unsigned": {},
        "wrong secret": signed_headers(body, "msg_1", secret="whsec_someone_else"),
        "altered body": signed_headers(body, "msg_1"),
        "five minutes old": signed_headers(body, "msg_1", at=int(time.time()) - 301),
        "garbage signature": signed_headers(body, "msg_1") | {"webhook-signature": "nonsense"},
        "unsigned junk": {},
    }[case]
    sent = {"altered body": body.replace(b"order-1", b"order-2"), "unsigned junk": b"\xff{"}.get(
        case, body
    )
    with pytest.raises(InvalidWebhookError):
        verify_webhook(sent, headers, WEBHOOK_SECRET)


def test_types_the_webhook_ignores_are_accepted_however_they_look() -> None:
    body = event_body("customer.created", {"id": "customer-1"})

    delivery = verify_webhook(body, signed_headers(body, "msg_1"), WEBHOOK_SECRET)

    assert delivery == WebhookDelivery("msg_1", "customer.created", None)


def test_a_prevented_dispute_is_left_to_its_refund() -> None:
    """Polar refunds to head off a chargeback; ``order.refunded`` logs that."""
    body = event_body("dispute.created", dispute("order-1") | {"status": "prevented"})

    delivery = verify_webhook(body, signed_headers(body, "msg_1"), WEBHOOK_SECRET)

    assert delivery.event is None


def test_an_order_from_an_endpoint_on_another_api_version_says_so() -> None:
    data = order(str(uuid.uuid4()))
    del data["total_amount"]
    body = event_body("order.paid", data).replace(b'"2026-10"', b'"2027-01"')

    with pytest.raises(InvalidWebhookError, match="API version 2027-01, not 2026-10"):
        verify_webhook(body, signed_headers(body, "msg_1"), WEBHOOK_SECRET)


def test_without_a_webhook_secret_payments_are_unavailable() -> None:
    body = event_body("order.paid", {})
    with pytest.raises(PaymentsUnavailableError):
        verify_webhook(body, signed_headers(body, "msg_1"), None)


def test_without_polar_settings_checkout_is_unavailable() -> None:
    request = CheckoutRequest(uuid.uuid4(), "https://a/ok", "https://a/no")
    with pytest.raises(PaymentsUnavailableError):
        asyncio.run(NoGateway().create_checkout(request))
    with pytest.raises(PaymentsUnavailableError):
        asyncio.run(NoGateway().checkout_status("checkout-1"))
    with pytest.raises(PaymentsUnavailableError):
        asyncio.run(NoGateway().is_event_pass("order-1"))


def test_a_server_gets_polar_only_with_a_token_and_a_product() -> None:
    log_only = EmailSettings(log_only=True)
    assert isinstance(create_app(local_settings(email=log_only)).state.payment_gateway, NoGateway)
    polar = PolarSettings(access_token="polar_oat_test", event_pass_product="product-pass")
    app = create_app(local_settings(email=log_only, polar=polar))
    assert isinstance(app.state.payment_gateway, PolarGateway)


# Polar's checkout statuses, held for the event read.


def _statuses() -> tuple[CheckoutStatusCache, FakeGateway, FakeClock]:
    clock = FakeClock()
    gateway = FakeGateway(clock)
    return CheckoutStatusCache(gateway, clock), gateway, clock


def test_a_checkout_status_is_held_for_30_seconds() -> None:
    statuses, gateway, clock = _statuses()
    assert asyncio.run(statuses.status("checkout-1")) is CheckoutStatus.OPEN
    gateway.paid_checkouts.add("checkout-1")

    clock.advance(timedelta(seconds=29))
    held = asyncio.run(statuses.status("checkout-1"))
    clock.advance(timedelta(seconds=2))
    fresh = asyncio.run(statuses.status("checkout-1"))

    assert (held, fresh) == (CheckoutStatus.OPEN, CheckoutStatus.PAID)
    assert gateway.status_reads == ["checkout-1", "checkout-1"]


def test_a_failed_read_is_held_for_20_seconds() -> None:
    statuses, gateway, clock = _statuses()
    gateway.unavailable = True
    with pytest.raises(PaymentsUnavailableError):
        asyncio.run(statuses.status("checkout-1"))
    gateway.unavailable = False

    clock.advance(timedelta(seconds=19))
    with pytest.raises(PaymentsUnavailableError):
        asyncio.run(statuses.status("checkout-1"))  # not asked again
    clock.advance(timedelta(seconds=2))

    assert asyncio.run(statuses.status("checkout-1")) is CheckoutStatus.OPEN
    assert gateway.status_reads == ["checkout-1", "checkout-1"]


def test_expired_answers_are_dropped_when_another_is_held() -> None:
    statuses, _, clock = _statuses()
    for checkout_id in ("checkout-1", "checkout-2"):
        asyncio.run(statuses.status(checkout_id))
    assert len(statuses) == 2

    clock.advance(timedelta(seconds=31))
    asyncio.run(statuses.status("checkout-3"))

    assert len(statuses) == 1


# Starting a checkout.


@db
def test_the_owner_gets_polars_payment_page_for_the_event(
    sign_in: SignIn, payment_gateway: FakeGateway
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 1_500)

    response = ada.post(f"/events/{event_id}/checkout")

    assert response.status_code == 200, response.text
    assert response.json() == {"url": "https://sandbox.polar.test/checkout/checkout-1"}
    [request] = payment_gateway.requests
    back = f"http://localhost:5173/events/{event_id}/setup/check"
    assert request == CheckoutRequest(
        uuid.UUID(event_id),
        f"{back}?checkout=done",
        f"{back}?checkout=cancelled",
        customer_email="ada@example.com",  # prefilled on Polar's page
    )
    assert _plan(ada, event_id) == "FREE"  # nothing changes until Polar says it's paid


@db
def test_a_list_over_the_event_pass_is_told_its_the_largest_plan_not_offered_checkout(
    sign_in: SignIn, payment_gateway: FakeGateway
) -> None:
    ada = sign_in("ada@example.com")
    assert ada.post(f"/events/{event_with(ada, 3_000)}/checkout").status_code == 200

    response = ada.post(f"/events/{event_with(ada, 3_001, 'Big fair')}/checkout")

    assert response.status_code == 402
    error = response.json()["error"]
    assert error["code"] == "plan_limit_exceeded"
    assert error["details"] == {
        "limit": "entries",
        "plan": "PASS",
        "lift": None,
        "allowed": 3_000,
        "requested": 3_001,
    }
    assert "largest plan for now" in error["message"]
    assert "@" not in error["message"]
    assert len(payment_gateway.requests) == 1


@db
def test_only_the_owner_of_a_free_unlocked_event_can_check_out(
    sign_in: SignIn, database_url: str, payment_gateway: FakeGateway
) -> None:
    ada = sign_in("ada@example.com")
    bob = sign_in("bob@example.com")
    free = ada.post("/events", json={"name": "Free fair"}).json()["id"]
    assert bob.post(f"/events/{free}/checkout").status_code == 404

    paid = paid_event(ada, database_url)
    assert ada.post(f"/events/{paid}/operators", json={"email": "bob@example.com"}).is_success
    assert bob.post(f"/events/{paid}/checkout").status_code == 403
    assert ada.post(f"/events/{paid}/checkout").status_code == 409  # already on the pass

    locked = frozen_event(ada, ada.post("/events", json={"name": "Locked"}).json()["id"])
    assert ada.post(f"/events/{locked}/checkout").status_code == 409
    assert payment_gateway.requests == []


@db
def test_checkout_needs_a_signed_in_account(client: TestClient) -> None:
    assert client.post(f"/events/{uuid.uuid4()}/checkout").status_code == 401


# The webhook.


@db
def test_a_paid_checkout_puts_the_event_on_the_event_pass(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 1_500)

    response = pay(client, event_id)

    assert response.status_code == 200, response.text
    assert response.json() == {"received": True}
    event = ada.get(f"/events/{event_id}").json()
    assert event["plan"] == "PASS"
    assert event["limits"]["entries"] == 3_000
    assert ada.post(f"/events/{event_id}/entries/freeze").status_code == 200
    # The amount and the pass, never card or billing details.
    assert _payment_records(database_url, event_id) == [
        (
            "payment.received",
            {"plan": "PASS", "amount": PASS_PRICE, "currency": "usd", "applied": True},
        ),
        ("plan.changed", {"plan": "PASS"}),
    ]


@db
def test_redelivered_payments_count_once(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Spring fair"}).json()["id"]
    body = event_body("order.paid", order(event_id))

    for _ in range(3):  # Polar retrying one delivery
        assert post(client, body, signed_headers(body, "msg_once")).status_code == 200
    assert pay(client, event_id).status_code == 200  # the same order in another delivery

    assert _types(database_url, event_id).count("payment.received") == 1
    assert _types(database_url, event_id).count("plan.changed") == 1
    assert _count(database_url, Payment) == 1


@db
@pytest.mark.parametrize(
    ("body_of", "header_of"),
    [
        (lambda body: body, lambda body: signed_headers(body, "msg_1", secret="whsec_forged")),
        (lambda body: body.replace(b"900", b"9"), lambda body: signed_headers(body, "msg_1")),
        (
            lambda body: body,
            lambda body: signed_headers(body, "msg_1", at=int(time.time()) - 600),
        ),
        (lambda body: body, lambda body: None),
    ],
    ids=["forged", "altered", "replayed late", "unsigned"],
)
def test_forged_or_stale_deliveries_change_nothing(
    sign_in: SignIn,
    client: TestClient,
    database_url: str,
    body_of: Any,
    header_of: Any,
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Spring fair"}).json()["id"]
    body = event_body("order.paid", order(event_id))

    response = post(client, body_of(body), header_of(body))

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "invalid_webhook"
    assert _plan(ada, event_id) == "FREE"
    assert _count(database_url, HandledWebhook) == 0


@db
def test_orders_that_are_not_an_event_pass_are_ignored(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Spring fair"}).json()["id"]
    other = order(event_id, metadata={})
    custom = order(event_id, metadata={"event_id": event_id, "plan": "CUSTOM"})
    garbled = order(event_id, metadata={"event_id": "not an event", "plan": "PASS"})
    unknown_event = order(str(uuid.uuid4()))

    for data in (other, custom, garbled, unknown_event):
        assert deliver(client, "order.paid", data).status_code == 200
    assert deliver(client, "customer.created", {"id": "customer-1"}).status_code == 200

    assert _plan(ada, event_id) == "FREE"
    assert _count(database_url, Payment) == 0


@db
def test_a_malformed_order_is_refused_so_polar_retries(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Spring fair"}).json()["id"]
    data = order(event_id)
    del data["total_amount"]

    response = deliver(client, "order.paid", data)

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "invalid_webhook"
    assert _count(database_url, HandledWebhook) == 0


@db
def test_a_payment_after_the_list_is_locked_in_is_logged_but_not_applied(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)

    assert pay(client, event_id).status_code == 200

    assert _plan(ada, event_id) == "FREE"
    assert _payment_records(database_url, event_id) == [
        (
            "payment.received",
            {"plan": "PASS", "amount": PASS_PRICE, "currency": "usd", "applied": False},
        ),
    ]


@db
def test_a_full_refund_before_the_freeze_puts_the_event_back_on_free(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Spring fair"}).json()["id"]
    pay(client, event_id)

    assert refund(client, event_id, "order-1", 400).status_code == 200
    assert _plan(ada, event_id) == "PASS"  # a partial refund keeps the pass
    assert refund(client, event_id, "order-1", PASS_PRICE).is_success
    assert refund(client, event_id, "order-1", 400).is_success  # late

    assert _plan(ada, event_id) == "FREE"
    assert _payment_records(database_url, event_id)[2:] == [
        ("payment.refunded", {"amount": 400, "currency": "usd", "full": False}),
        ("payment.refunded", {"amount": 500, "currency": "usd", "full": True}),
        ("plan.changed", {"plan": "FREE"}),
    ]


@db
def test_a_refund_after_the_freeze_is_logged_and_the_plan_stays(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 1_500)
    pay(client, event_id)
    assert ada.post(f"/events/{event_id}/entries/freeze").status_code == 200

    assert refund(client, event_id, "order-1", PASS_PRICE).is_success

    assert _plan(ada, event_id) == "PASS"
    assert _payment_records(database_url, event_id)[-1] == (
        "payment.refunded",
        {"amount": PASS_PRICE, "currency": "usd", "full": True},
    )


@db
def test_refunding_a_second_payment_keeps_the_pass_the_first_paid_for(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Spring fair"}).json()["id"]
    pay(client, event_id, "order-first")
    pay(client, event_id, "order-twice")  # paid in a second tab

    assert refund(client, event_id, "order-twice", PASS_PRICE).is_success

    assert _plan(ada, event_id) == "PASS"
    records = _payment_records(database_url, event_id)
    assert [p.get("applied") for t, p in records if t == "payment.received"] == [True, False]


@db
def test_chargebacks_are_logged_and_unknown_payments_ignored(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Spring fair"}).json()["id"]
    pay(client, event_id)

    assert deliver(client, "dispute.created", dispute("order-1")).status_code == 200
    assert deliver(client, "dispute.created", dispute("order-elsewhere")).status_code == 200
    elsewhere = order(event_id, "order-elsewhere", status="refunded", refunded=900, metadata={})
    assert deliver(client, "order.refunded", elsewhere).is_success

    assert _payment_records(database_url, event_id)[-1] == (
        "payment.disputed",
        {"amount": PASS_PRICE, "currency": "usd"},
    )
    assert _plan(ada, event_id) == "PASS"


@db
def test_the_audit_chain_still_verifies_with_payments_in_it(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Spring fair"}).json()["id"]
    pay(client, event_id)
    refund(client, event_id, "order-1", PASS_PRICE)

    async def records() -> list[AuditRecord]:
        engine = create_engine(database_url)
        async with create_sessionmaker(engine)() as session:
            found = await AuditRepository(session, uuid.UUID(event_id)).records()
        await engine.dispose()
        return found

    verify_chain(uuid.UUID(event_id), asyncio.run(records()))


@db
def test_a_payment_landing_during_the_freeze_waits_its_turn(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 1_500)  # over Free: it freezes only if the payment lands first
    paid = OrderPaid("order-1", "checkout-1", uuid.UUID(event_id), PASS_PRICE, "usd")
    delivery = WebhookDelivery("msg_race", "order.paid", paid)

    async def race() -> tuple[int, str]:
        engine = create_engine(database_url)
        make_session = create_sessionmaker(engine)
        async with make_session() as session:
            owner = await AccountRepository(session).get_or_create("ada@example.com")

        async def freeze() -> int:
            async with make_session() as session:
                events = EventService(session, owner, Outbox(), "http://app", FakeClock())
                try:
                    await EntryService(session, events, FakeClock()).freeze(uuid.UUID(event_id))
                except PlanLimitExceededError:
                    return 402
                return 200

        async def webhook() -> None:
            async with make_session() as session:
                await PaymentWebhooks(session, FakeClock(), FakeGateway()).handle(delivery)

        status, _ = await asyncio.wait_for(asyncio.gather(freeze(), webhook()), timeout=20)
        await engine.dispose()
        return status, _plan(ada, event_id)

    status, plan = asyncio.run(race())
    assert status in (200, 402)
    assert plan == "PASS"
    records = _payment_records(database_url, event_id)
    applied = [payload["applied"] for type_, payload in records if type_ == "payment.received"]
    assert applied == [True]  # either order, the pass applies: a 402 freeze froze nothing


@db
def test_buying_again_returns_to_the_open_payment_page(
    sign_in: SignIn, payment_gateway: FakeGateway, clock: FakeClock
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 1_500)
    first = ada.post(f"/events/{event_id}/checkout").json()["url"]

    clock.advance(timedelta(minutes=54))  # another tab, a reload: still payable
    assert ada.post(f"/events/{event_id}/checkout").json()["url"] == first
    assert len(payment_gateway.requests) == 1
    assert payment_gateway.status_timeouts == [None]  # asked afresh, with Polar's usual time

    clock.advance(timedelta(minutes=2))  # under five minutes left: a fresh one
    second = ada.post(f"/events/{event_id}/checkout").json()["url"]
    assert second != first
    assert len(payment_gateway.requests) == 2


@db
def test_a_checkout_whose_payment_failed_is_replaced(
    sign_in: SignIn, payment_gateway: FakeGateway
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 1_500)
    first = ada.post(f"/events/{event_id}/checkout").json()["url"]

    payment_gateway.dead_checkouts.add("checkout-1")

    assert ada.post(f"/events/{event_id}/checkout").json()["url"] != first


@db
def test_an_event_refunded_back_to_free_can_buy_the_pass_again(
    sign_in: SignIn, client: TestClient, payment_gateway: FakeGateway
) -> None:
    """Polar still calls the refunded checkout succeeded; its page can't take a second payment."""
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 1_500)
    first = ada.post(f"/events/{event_id}/checkout").json()["url"]
    pay(client, event_id, checkout_id="checkout-1")
    refund(client, event_id, "order-1", PASS_PRICE, checkout_id="checkout-1")
    assert _plan(ada, event_id) == "FREE"

    again = ada.post(f"/events/{event_id}/checkout")

    assert again.status_code == 200, again.text
    assert again.json()["url"] != first
    assert len(payment_gateway.requests) == 2


# The pending checkout, on the event read.


@db
def test_the_event_read_follows_a_checkout_from_open_to_paid_to_the_pass(
    sign_in: SignIn,
    client: TestClient,
    payment_gateway: FakeGateway,
    clock: FakeClock,
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 1_500)
    ada.post(f"/events/{event_id}/checkout")
    assert _pass_checkout(ada, event_id) == {"status": "open"}

    payment_gateway.paid_checkouts.add("checkout-1")  # paid on Polar's page
    clock.advance(timedelta(seconds=29))
    assert _pass_checkout(ada, event_id) == {"status": "open"}  # Polar's answer is held
    assert payment_gateway.status_reads == ["checkout-1"]
    clock.advance(timedelta(seconds=2))
    assert _pass_checkout(ada, event_id) == {"status": "paid"}  # another tab, a reload

    pay(client, event_id, checkout_id="checkout-1")  # the webhook lands
    event = ada.get(f"/events/{event_id}").json()
    assert (event["plan"], event["pass_checkout"]) == ("PASS", None)


@db
def test_an_operator_sees_the_pass_on_its_way_too(
    sign_in: SignIn, database_url: str, payment_gateway: FakeGateway
) -> None:
    ada = sign_in("ada@example.com")
    bob = sign_in("bob@example.com")
    event_id = event_with(ada, 10)
    set_plan(database_url, event_id)  # a pass that was refunded, keeping its operator
    assert ada.post(f"/events/{event_id}/operators", json={"email": "bob@example.com"}).is_success
    set_plan(database_url, event_id, Plan.FREE)
    ada.post(f"/events/{event_id}/checkout")
    payment_gateway.paid_checkouts.add("checkout-1")

    assert _pass_checkout(bob, event_id) == {"status": "paid"}


@db
def test_a_dead_checkout_is_not_pending(sign_in: SignIn, payment_gateway: FakeGateway) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 1_500)
    ada.post(f"/events/{event_id}/checkout")
    payment_gateway.dead_checkouts.add("checkout-1")

    assert _pass_checkout(ada, event_id) is None


@db
def test_polar_isnt_asked_about_an_event_with_no_checkout(
    sign_in: SignIn, payment_gateway: FakeGateway
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 10)

    assert _pass_checkout(ada, event_id) is None
    assert payment_gateway.status_reads == []


@db
def test_polar_isnt_asked_about_a_locked_in_event(
    sign_in: SignIn, payment_gateway: FakeGateway
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 10)
    ada.post(f"/events/{event_id}/checkout")
    assert ada.post(f"/events/{event_id}/entries/freeze").status_code == 200

    assert _pass_checkout(ada, event_id) is None
    assert payment_gateway.status_reads == []


@db
def test_polar_isnt_asked_about_an_event_already_on_a_paid_plan(
    sign_in: SignIn, database_url: str, payment_gateway: FakeGateway
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 10)
    ada.post(f"/events/{event_id}/checkout")
    set_plan(database_url, event_id)  # granted

    assert _pass_checkout(ada, event_id) is None
    assert payment_gateway.status_reads == []


@db
def test_a_checkout_refunded_back_to_free_is_spent_not_pending(
    sign_in: SignIn, client: TestClient, payment_gateway: FakeGateway
) -> None:
    """Polar still calls it succeeded, but its order is recorded: nothing is on its way."""
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 10)
    ada.post(f"/events/{event_id}/checkout")
    pay(client, event_id, checkout_id="checkout-1")
    refund(client, event_id, "order-1", PASS_PRICE, checkout_id="checkout-1")
    assert _plan(ada, event_id) == "FREE"

    assert _pass_checkout(ada, event_id) is None
    assert payment_gateway.status_reads == []


@db
def test_polar_isnt_asked_about_a_checkout_abandoned_over_a_day_ago(
    sign_in: SignIn, payment_gateway: FakeGateway, clock: FakeClock
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 1_500)
    ada.post(f"/events/{event_id}/checkout")  # expires in an hour
    clock.advance(timedelta(hours=24, minutes=59))
    assert _pass_checkout(ada, event_id) == {"status": "open"}  # a day past expiry: still asked

    clock.advance(timedelta(minutes=2))

    assert _pass_checkout(ada, event_id) is None
    assert payment_gateway.status_reads == ["checkout-1"]


@db
def test_the_event_read_still_answers_while_polar_is_unavailable(
    sign_in: SignIn, payment_gateway: FakeGateway
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 1_500)
    ada.post(f"/events/{event_id}/checkout")
    payment_gateway.unavailable = True

    response = ada.get(f"/events/{event_id}")

    assert response.status_code == 200, response.text
    assert response.json()["pass_checkout"] is None


@db
def test_while_polar_is_down_the_event_read_doesnt_wait_on_it_again_for_20_seconds(
    sign_in: SignIn, payment_gateway: FakeGateway, clock: FakeClock
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 1_500)
    ada.post(f"/events/{event_id}/checkout")
    payment_gateway.unavailable = True
    assert _pass_checkout(ada, event_id) is None

    payment_gateway.unavailable = False
    clock.advance(timedelta(seconds=19))
    assert _pass_checkout(ada, event_id) is None  # the failure is held
    assert payment_gateway.status_reads == ["checkout-1"]

    clock.advance(timedelta(seconds=2))
    assert _pass_checkout(ada, event_id) == {"status": "open"}
    assert payment_gateway.status_timeouts == [3.0, 3.0]  # sooner than the client's own


@db
def test_the_events_list_never_asks_polar(sign_in: SignIn, payment_gateway: FakeGateway) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 1_500)
    ada.post(f"/events/{event_id}/checkout")
    payment_gateway.paid_checkouts.add("checkout-1")

    [listed] = ada.get("/events").json()

    assert listed["pass_checkout"] is None
    assert payment_gateway.status_reads == []


@db
def test_a_refund_arriving_before_its_payment_is_retried_after_it(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Spring fair"}).json()["id"]
    data = order(event_id, status="refunded", refunded=PASS_PRICE)
    body = event_body("order.refunded", data)

    early = post(client, body, signed_headers(body, "msg_refund"))
    assert early.status_code == 409
    assert early.json()["error"]["code"] == "payment_not_recorded"
    assert _count(database_url, HandledWebhook) == 0  # so Polar's retry is handled

    pay(client, event_id)
    assert _plan(ada, event_id) == "PASS"
    assert post(client, body, signed_headers(body, "msg_refund")).status_code == 200  # the retry
    assert _plan(ada, event_id) == "FREE"


@db
def test_a_dispute_arriving_before_its_payment_is_retried_after_it(
    sign_in: SignIn, client: TestClient, database_url: str, payment_gateway: FakeGateway
) -> None:
    """A dispute doesn't carry the order's metadata: Polar is asked whether it's ours."""
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Spring fair"}).json()["id"]
    payment_gateway.event_passes.add("order-1")
    body = event_body("dispute.created", dispute("order-1"))

    assert post(client, body, signed_headers(body, "msg_dispute")).status_code == 409

    pay(client, event_id)
    assert post(client, body, signed_headers(body, "msg_dispute")).status_code == 200
    assert _types(database_url, event_id)[-1] == "payment.disputed"


@db
def test_refunding_a_payment_that_wasnt_applied_leaves_a_granted_plan(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Spring fair"}).json()["id"]
    set_plan(database_url, event_id)  # granted, say as a comp
    pay(client, event_id)  # paid as well: logged, not applied

    assert refund(client, event_id, "order-1", PASS_PRICE).is_success

    assert _plan(ada, event_id) == "PASS"
