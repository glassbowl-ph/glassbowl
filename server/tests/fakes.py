"""Test doubles shared by the server tests."""

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlparse

from fastapi.testclient import TestClient

from glassbowl_draw.drand import Beacon, BeaconSignatureInvalidError, BeaconUnavailableError
from glassbowl_server.errors import EmailUnavailableError, PaymentsUnavailableError
from glassbowl_server.integrations.email import EmailMessage
from glassbowl_server.integrations.payments import Checkout, CheckoutRequest, CheckoutStatus

SignIn = Callable[[str], TestClient]


@dataclass
class FakeClock:
    now: datetime = field(default_factory=lambda: datetime(2027, 4, 1, 9, 0, tzinfo=UTC))

    def __call__(self) -> datetime:
        return self.now

    def advance(self, by: timedelta) -> None:
        self.now += by


@dataclass
class Outbox:
    messages: list[EmailMessage] = field(default_factory=list)
    down: bool = False  # True: sending fails the way Resend being unreachable does

    async def send(self, message: EmailMessage) -> None:
        if self.down:
            raise EmailUnavailableError("the email couldn't be sent; try again in a moment")
        self.messages.append(message)

    def last_to(self, email: str) -> EmailMessage:
        return next(m for m in reversed(self.messages) if m.to == email)

    def sign_in_token(self, email: str) -> str:
        link = next(word for word in self.last_to(email).body.split() if "/sign-in?" in word)
        return parse_qs(urlparse(link).query)["token"][0]

    def sign_in_code(self, email: str) -> str:
        """The code in the plain-text version, on a line of its own (``481 203``), as written."""
        found = re.search(r"^(\d{3} \d{3})$", self.last_to(email).body, re.MULTILINE)
        assert found, "no sign-in code in the email"
        return found.group(1)


@dataclass
class FakeBeacons:
    """Beacons by round: ``publish`` makes one available; others raise ``BeaconUnavailableError``,
    and rounds in ``forged`` raise ``BeaconSignatureInvalidError``. Signatures aren't checked
    here; the real source verifies them before returning. ``latest`` is drand's newest round as
    the server sees it (``None``: drand unreachable)."""

    published: dict[int, bytes] = field(default_factory=dict)
    fetches: list[int] = field(default_factory=list)
    forged: set[int] = field(default_factory=set)
    latest: int | None = 0

    def publish(self, round_: int, randomness: bytes) -> None:
        self.published[round_] = randomness

    async def fetch(self, round_: int) -> Beacon:
        self.fetches.append(round_)
        if round_ in self.forged:
            raise BeaconSignatureInvalidError(f"round {round_} forged")
        if round_ not in self.published:
            raise BeaconUnavailableError(f"round {round_} not published")
        return Beacon(round_, self.published[round_], b"\x01" * 48)

    async def latest_round(self) -> int:
        if self.latest is None:
            raise BeaconUnavailableError("drand unreachable")
        return self.latest


@dataclass
class FakeGateway:
    """Stands in for Polar: records each checkout and returns a made-up session and page that
    expire ``lifetime`` after the clock's time. ``dead_checkouts`` are those Polar would say
    expired or failed, ``paid_checkouts`` those it would say are paid, and ``event_passes`` the
    orders it would say are ours. ``status_reads`` lists each checkout whose status was asked
    for, and ``status_timeouts`` the timeout each read asked for; ``unavailable`` makes those
    reads fail the way Polar being unreachable does."""

    clock: FakeClock = field(default_factory=FakeClock)
    lifetime: timedelta = timedelta(hours=1)
    requests: list[CheckoutRequest] = field(default_factory=list)
    dead_checkouts: set[str] = field(default_factory=set)
    paid_checkouts: set[str] = field(default_factory=set)
    event_passes: set[str] = field(default_factory=set)
    status_reads: list[str] = field(default_factory=list)
    status_timeouts: list[float | None] = field(default_factory=list)
    unavailable: bool = False

    async def create_checkout(self, request: CheckoutRequest) -> Checkout:
        self.requests.append(request)
        checkout_id = f"checkout-{len(self.requests)}"
        url = f"https://sandbox.polar.test/checkout/{checkout_id}"
        return Checkout(checkout_id, url, self.clock() + self.lifetime)

    async def checkout_status(
        self, checkout_id: str, *, timeout: float | None = None
    ) -> CheckoutStatus:
        self.status_reads.append(checkout_id)
        self.status_timeouts.append(timeout)
        if self.unavailable:
            raise PaymentsUnavailableError("the payment page couldn't be opened; try again")
        if checkout_id in self.dead_checkouts:
            return CheckoutStatus.DEAD
        if checkout_id in self.paid_checkouts:
            return CheckoutStatus.PAID
        return CheckoutStatus.OPEN

    async def is_event_pass(self, order_id: str) -> bool:
        return order_id in self.event_passes
