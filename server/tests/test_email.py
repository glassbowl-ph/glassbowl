"""Outgoing email (#33): Resend over HTTPS in production, the log only locally."""

import asyncio
import dataclasses
import json
import logging

import httpx2
import pytest
from app_settings import local_settings
from fakes import FakeClock, Outbox, SignIn
from fastapi.testclient import TestClient
from paid import paid_event
from pydantic import SecretStr

from glassbowl_server.api.csrf import CLIENT_HEADER
from glassbowl_server.app import create_app
from glassbowl_server.config import AppSettings, AuthSettings, EmailSettings
from glassbowl_server.errors import EmailUnavailableError
from glassbowl_server.integrations.email import (
    DEFAULT_SENDER,
    RESEND_URL,
    EmailMessage,
    LogEmailSender,
    ResendEmailSender,
)

MESSAGE = EmailMessage(
    to="ada@example.com",
    subject="Your Glassbowl sign-in link",
    body="Sign in: https://glassbowl.app/sign-in?token=SECRET",
)
LOG_ONLY = EmailSettings(log_only=True)

Reply = httpx2.Response | Exception


class _Waits(list[float]):
    """Records the pauses a sender asks for instead of sleeping through them."""

    async def __call__(self, seconds: float) -> None:
        self.append(seconds)


def _sender(*replies: Reply) -> tuple[ResendEmailSender, list[httpx2.Request], _Waits]:
    """A sender whose Resend answers with ``replies`` in turn; the requests it got and the
    pauses it took."""
    seen: list[httpx2.Request] = []
    queue = list(replies)
    waits = _Waits()

    def handle(request: httpx2.Request) -> httpx2.Response:
        seen.append(request)
        reply = queue.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    transport = httpx2.MockTransport(handle)
    return ResendEmailSender("re_test_key", transport=transport, sleep=waits), seen, waits


def _refusal(status: int, name: str, **headers: str) -> httpx2.Response:
    return httpx2.Response(
        status, json={"name": name, "message": f"details for {MESSAGE.to}"}, headers=headers
    )


def _send(sender: ResendEmailSender, message: EmailMessage = MESSAGE) -> None:
    async def go() -> None:
        try:
            await sender.send(message)
        finally:
            await sender.close()

    asyncio.run(go())


def test_a_message_goes_to_resend_as_plain_text_from_glassbowl() -> None:
    sender, seen, _ = _sender(httpx2.Response(200, json={"id": "4ef9a417"}))
    _send(sender)
    (request,) = seen
    assert (request.method, str(request.url)) == ("POST", RESEND_URL)
    assert request.headers["authorization"] == "Bearer re_test_key"
    assert request.headers["idempotency-key"]
    assert request.headers["user-agent"] == "glassbowl-server"
    assert json.loads(request.content) == {
        "from": "Glassbowl <noreply@mail.glassbowl.app>",
        "to": ["ada@example.com"],
        "subject": "Your Glassbowl sign-in link",
        "text": "Sign in: https://glassbowl.app/sign-in?token=SECRET",
    }
    assert DEFAULT_SENDER == "Glassbowl <noreply@mail.glassbowl.app>"


def test_a_message_with_html_sends_it_next_to_the_text() -> None:
    sender, seen, _ = _sender(httpx2.Response(200, json={"id": "4ef9a417"}))
    _send(sender, dataclasses.replace(MESSAGE, html="<p>Sign in</p>"))
    sent = json.loads(seen[0].content)
    assert (sent["text"], sent["html"]) == (MESSAGE.body, "<p>Sign in</p>")


OK = httpx2.Response(200, json={"id": "4ef9a417"})


@pytest.mark.parametrize(
    ("first", "pause"),
    [
        (_refusal(500, "internal_server_error"), 0.5),
        (_refusal(429, "rate_limit_exceeded", **{"retry-after": "1"}), 1.0),
        (_refusal(429, "rate_limit_exceeded", **{"retry-after": "30"}), 2.0),
        (_refusal(409, "concurrent_idempotent_requests"), 0.5),
        (httpx2.ConnectError("dropped"), 0.5),
        (httpx2.ReadTimeout("slow"), 0.5),
    ],
    ids=["server error", "rate limited", "long retry-after", "in flight", "unreachable", "slow"],
)
def test_a_brief_failure_is_retried_once_with_the_same_idempotency_key(
    first: Reply, pause: float
) -> None:
    sender, seen, waits = _sender(first, OK)
    _send(sender)
    assert len(seen) == 2
    assert seen[0].headers["idempotency-key"] == seen[1].headers["idempotency-key"]
    assert waits == [pause]


@pytest.mark.parametrize(
    ("status", "name"),
    [
        (422, "validation_error"),
        (401, "missing_api_key"),
        (403, "invalid_api_key"),
        (409, "invalid_idempotent_request"),
    ],
)
def test_a_refused_message_isnt_retried_and_only_its_status_and_name_are_logged(
    status: int, name: str, caplog: pytest.LogCaptureFixture
) -> None:
    sender, seen, waits = _sender(_refusal(status, name))
    with caplog.at_level(logging.DEBUG), pytest.raises(EmailUnavailableError):
        _send(sender)
    assert (len(seen), waits) == (1, [])
    assert f"{status} {name}" in caplog.text
    for secret in ("SECRET", "re_test_key", MESSAGE.to):  # sign-in link, API key, address
        assert secret not in caplog.text


@pytest.mark.parametrize("name", ["daily_quota_exceeded", "monthly_quota_exceeded"])
def test_a_used_up_quota_isnt_retried_and_is_logged_as_an_error(
    name: str, caplog: pytest.LogCaptureFixture
) -> None:
    sender, seen, waits = _sender(_refusal(429, name, **{"retry-after": "1"}))
    with caplog.at_level(logging.WARNING), pytest.raises(EmailUnavailableError):
        _send(sender)
    assert (len(seen), waits) == (1, [])
    assert [r.levelno for r in caplog.records] == [logging.ERROR]
    assert name in caplog.text


def test_resend_down_both_times_is_503_for_the_caller() -> None:
    sender, seen, waits = _sender(httpx2.Response(503), httpx2.ConnectError("down"))
    with pytest.raises(EmailUnavailableError, match="try again"):
        _send(sender)
    assert (len(seen), waits) == (2, [0.5])


def test_the_sender_can_be_closed_and_used_again() -> None:
    """The app's lifespan closes the sender; a second lifespan (tests, reloads) reuses it."""
    sender, seen, _ = _sender(OK, OK)
    _send(sender)
    _send(sender)
    assert len(seen) == 2


def test_logging_email_is_refused_wherever_the_app_looks_deployed() -> None:
    with pytest.raises(ValueError, match="GB_EMAIL_LOG_ONLY is for local development only"):
        local_settings(email=LOG_ONLY, auth=AuthSettings(secure_cookies=True))
    with pytest.raises(ValueError, match="GB_EMAIL_LOG_ONLY is for local development only"):
        local_settings(email=LOG_ONLY, app=AppSettings(url="https://glassbowl.app"))
    local_settings(email=LOG_ONLY)


def test_the_app_sends_through_resend_when_it_has_a_key() -> None:
    settings = local_settings(email=EmailSettings(resend_api_key=SecretStr("re_live_key")))
    sender = create_app(settings).state.email_sender
    assert isinstance(sender, ResendEmailSender)
    asyncio.run(sender.close())
    local = local_settings(email=LOG_ONLY)
    assert isinstance(create_app(local).state.email_sender, LogEmailSender)
    with pytest.raises(RuntimeError, match="GB_EMAIL_RESEND_API_KEY"):
        create_app(local_settings())


class _Down:
    async def send(self, message: EmailMessage) -> None:
        raise EmailUnavailableError("the email couldn't be sent; try again in a moment")


@pytest.mark.db
def test_a_sign_in_link_that_cant_be_sent_is_503(database_url: str, clock: FakeClock) -> None:
    settings = local_settings(database_url)
    app = create_app(settings, email_sender=_Down(), clock=clock)
    with TestClient(app, headers={CLIENT_HEADER: "tests"}) as client:
        response = client.post("/auth/sign-in", json={"email": "ada@example.com"})
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "email_unavailable"


@pytest.mark.db
def test_an_operator_invite_stands_when_its_email_cant_be_sent(
    sign_in: SignIn, outbox: Outbox, database_url: str
) -> None:
    """The invite is committed before the email goes: answering 503 would invite a retry that
    then conflicts. The operator can still sign in with their address."""
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    outbox.down = True
    response = ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"})
    assert response.status_code == 201
    members = ada.get(f"/events/{event_id}/members").json()
    assert {m["email"] for m in members} == {"ada@example.com", "cy@example.com"}
    cy = next(m for m in members if m["email"] == "cy@example.com")
    assert (cy["signed_in"], cy["invite_email_failed"]) == (False, True)


@pytest.mark.db
def test_send_again_resends_an_invite_and_clears_the_failure(
    sign_in: SignIn, outbox: Outbox, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    outbox.down = True
    cy = ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"}).json()
    assert cy["invite_email_failed"] is True
    outbox.down = False
    again = ada.post(f"/events/{event_id}/operators/{cy['account_id']}/invite")
    assert again.status_code == 200
    assert again.json()["invite_email_failed"] is False
    resent = outbox.last_to("cy@example.com").body
    assert "Spring fair" in resent
    assert f"/sign-in?next=%2Fevents%2F{event_id}" in resent
    # Still not signed in, so it can go again (the email got lost), within the inbox's limit.
    sent = len(outbox.messages)
    twice = ada.post(f"/events/{event_id}/operators/{cy['account_id']}/invite")
    assert twice.status_code == 200 and len(outbox.messages) == sent + 1


@pytest.mark.db
def test_a_delivered_invite_is_resent_within_the_inbox_limit_and_not_after_sign_in(
    sign_in: SignIn, outbox: Outbox, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    cy = ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"}).json()
    url = f"/events/{event_id}/operators/{cy['account_id']}/invite"
    # Counted as sign-in emails to that inbox (5 in 15 minutes by default), never a flood.
    answers = [ada.post(url).status_code for _ in range(6)]
    assert answers == [200] * 5 + [429]
    assert sum(1 for m in outbox.messages if m.to == "cy@example.com") == 6  # the invite + 5
    # Resends have their own share of the inbox's limit: Cy still gets a sign-in code (asked of
    # the same app, whose limits the resends used).
    sent = len(outbox.messages)
    assert ada.post("/auth/sign-in", json={"email": "cy@example.com"}).status_code == 202
    assert len(outbox.messages) == sent + 1
    assert outbox.sign_in_token("cy@example.com")

    dee = ada.post(f"/events/{event_id}/operators", json={"email": "dee@example.com"}).json()
    sign_in("dee@example.com")
    signed_in = ada.post(f"/events/{event_id}/operators/{dee['account_id']}/invite")
    assert signed_in.status_code == 409


@pytest.mark.db
def test_only_the_owner_can_resend_and_only_to_an_operator(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    cy = ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"}).json()
    owner = ada.get("/me").json()["id"]
    assert ada.post(f"/events/{event_id}/operators/{owner}/invite").status_code == 404
    cy_client = sign_in("cy@example.com")
    resend = cy_client.post(f"/events/{event_id}/operators/{cy['account_id']}/invite")
    assert resend.status_code == 403
