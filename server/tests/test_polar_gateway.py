"""``PolarGateway`` against Polar's API as the SDK calls it, with the HTTP answered in the test."""

import asyncio
import json
import logging
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime

import httpx2
import pytest
from polar_events import checkout, order

from glassbowl_server.errors import PaymentsUnavailableError
from glassbowl_server.integrations.payments import (
    Checkout,
    CheckoutRequest,
    CheckoutStatus,
    PolarGateway,
)


@dataclass
class FakePolar:
    """Answers the SDK's requests with ``answer``, and keeps them in ``sent``."""

    answer: Callable[[httpx2.Request], httpx2.Response] = lambda _: httpx2.Response(500)
    sent: list[httpx2.Request] = field(default_factory=list)

    def handle(self, request: httpx2.Request) -> httpx2.Response:
        self.sent.append(request)
        return self.answer(request)


@pytest.fixture
def polar(monkeypatch: pytest.MonkeyPatch) -> FakePolar:
    fake = FakePolar()
    real = httpx2.AsyncClient
    monkeypatch.setattr(
        httpx2,
        "AsyncClient",
        lambda **kw: real(transport=httpx2.MockTransport(fake.handle), **kw),
    )
    return fake


def _gateway() -> PolarGateway:
    return PolarGateway("polar_oat_test", "product-pass", "sandbox")


def _run[T](call: Callable[[PolarGateway], Awaitable[T]], gateway: PolarGateway | None = None) -> T:
    """``call`` on a gateway, closed afterwards as the app closes it."""
    gateway = gateway or _gateway()

    async def go() -> T:
        try:
            return await call(gateway)
        finally:
            await gateway.close()

    return asyncio.run(go())


def test_a_checkout_is_created_for_the_pass_with_the_events_metadata(polar: FakePolar) -> None:
    created = checkout(expires_at="2027-04-01T10:00:00Z")
    polar.answer = lambda _: httpx2.Response(201, json=created)
    event_id = uuid.uuid4()
    request = CheckoutRequest(event_id, "https://app/done", "https://app/back")

    found = _run(lambda g: g.create_checkout(request))

    assert found == Checkout(
        "checkout-1",
        "https://sandbox.polar.sh/checkout/checkout-1",
        datetime(2027, 4, 1, 10, tzinfo=UTC),
    )
    [sent] = polar.sent
    assert (sent.method, str(sent.url)) == ("POST", "https://sandbox-api.polar.sh/v1/checkouts/")
    assert sent.headers["authorization"] == "Bearer polar_oat_test"
    assert json.loads(sent.content) == {
        "products": ["product-pass"],
        "metadata": {"event_id": str(event_id), "plan": "PASS"},
        "success_url": "https://app/done",
        "return_url": "https://app/back",
    }


def test_the_buyers_email_is_prefilled_unless_polar_refuses_it(
    polar: FakePolar, caplog: pytest.LogCaptureFixture
) -> None:
    created = checkout(expires_at="2027-04-01T10:00:00Z")
    refused = {"detail": [{"loc": ["body", "customer_email"], "msg": "not valid", "type": "x"}]}
    polar.answer = lambda _: httpx2.Response(201, json=created)
    request = CheckoutRequest(
        uuid.uuid4(), "https://app/done", "https://app/back", customer_email="ada@glassbowl.app"
    )

    _run(lambda g: g.create_checkout(request))
    assert json.loads(polar.sent[0].content)["customer_email"] == "ada@glassbowl.app"

    # Polar turns some addresses away (example.com): the checkout opens without one.
    answers = iter([httpx2.Response(422, json=refused), httpx2.Response(201, json=created)])
    polar.answer = lambda _: next(answers)
    polar.sent.clear()
    with caplog.at_level(logging.WARNING):
        found = _run(lambda g: g.create_checkout(request))
    assert found.checkout_id == "checkout-1"
    first, second = (json.loads(sent.content) for sent in polar.sent)
    assert first["customer_email"] == "ada@glassbowl.app"
    assert "customer_email" not in second
    assert "ada@glassbowl.app" not in caplog.text

    # A 422 about anything else isn't retried: it's a real error.
    other = {"detail": [{"loc": ["body", "success_url"], "msg": "not valid", "type": "x"}]}
    polar.answer = lambda _: httpx2.Response(422, json=other)
    polar.sent.clear()
    with pytest.raises(PaymentsUnavailableError):
        _run(lambda g: g.create_checkout(request))
    assert len(polar.sent) == 1


@pytest.mark.parametrize(
    ("polar_status", "status"),
    [
        ("open", CheckoutStatus.OPEN),
        ("confirmed", CheckoutStatus.PAID),
        ("succeeded", CheckoutStatus.PAID),
        ("expired", CheckoutStatus.DEAD),
        ("failed", CheckoutStatus.DEAD),
    ],
)
def test_a_checkout_is_open_until_it_is_paid_expires_or_fails(
    polar: FakePolar, polar_status: str, status: CheckoutStatus
) -> None:
    polar.answer = lambda _: httpx2.Response(200, json=checkout(status=polar_status))

    assert _run(lambda g: g.checkout_status("checkout-1")) is status
    assert polar.sent[0].url.path == "/v1/checkouts/checkout-1"


def test_a_checkout_status_read_can_give_up_sooner_than_the_client(polar: FakePolar) -> None:
    polar.answer = lambda _: httpx2.Response(200, json=checkout())

    _run(lambda g: g.checkout_status("checkout-1"))
    _run(lambda g: g.checkout_status("checkout-1", timeout=3.0))

    usual, sooner = (sent.extensions["timeout"]["read"] for sent in polar.sent)
    assert (usual, sooner) == (10.0, 3.0)


def test_a_checkout_or_order_polar_doesnt_know_is_dead_and_not_ours(polar: FakePolar) -> None:
    missing = {"error": "ResourceNotFound", "detail": "Not found"}
    polar.answer = lambda _: httpx2.Response(404, json=missing)

    assert _run(lambda g: g.checkout_status("checkout-1")) is CheckoutStatus.DEAD
    assert _run(lambda g: g.is_event_pass("order-1")) is False


def test_only_an_order_marked_as_a_pass_is_one(polar: FakePolar) -> None:
    event_id = str(uuid.uuid4())
    orders = {
        "order-pass": order(event_id, "order-pass"),
        "order-custom": order(event_id, "order-custom", metadata={"event_id": event_id}),
    }
    polar.answer = lambda request: httpx2.Response(
        200, json=orders[request.url.path.rsplit("/", 1)[-1]]
    )

    assert _run(lambda g: g.is_event_pass("order-pass")) is True
    assert _run(lambda g: g.is_event_pass("order-custom")) is False


def test_polar_failing_means_payments_are_unavailable_without_logging_its_words(
    polar: FakePolar, caplog: pytest.LogCaptureFixture
) -> None:
    polar.answer = lambda _: httpx2.Response(503, text="card 4242 refused")
    request = CheckoutRequest(uuid.uuid4(), "https://app/done", "https://app/back")

    with caplog.at_level(logging.ERROR), pytest.raises(PaymentsUnavailableError):
        _run(lambda g: g.create_checkout(request))

    assert "PolarServerError 503" in caplog.text
    assert "4242" not in caplog.text


def test_the_client_opens_again_after_it_is_closed(polar: FakePolar) -> None:
    polar.answer = lambda _: httpx2.Response(200, json=checkout())
    gateway = _gateway()

    for _ in range(2):  # the second after the first closed it
        assert _run(lambda g: g.checkout_status("checkout-1"), gateway) is CheckoutStatus.OPEN
    assert len(polar.sent) == 2
