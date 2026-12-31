import asyncio
import hashlib
import hmac
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

import pytest
from app_settings import TEST_SIGN_IN_CODE_KEY, local_settings
from fakes import FakeClock, Outbox, SignIn
from fastapi import FastAPI
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy import func, select

from glassbowl_server.api.csrf import CLIENT_HEADER
from glassbowl_server.app import create_app
from glassbowl_server.config import LOCAL_SIGN_IN_CODE_KEY, AppSettings, AuthSettings
from glassbowl_server.db import create_engine, create_sessionmaker
from glassbowl_server.models import Account, SignInToken
from glassbowl_server.repositories.accounts import SignInTokenRepository
from glassbowl_server.services.auth import CODE_ATTEMPTS, AuthService

pytestmark = pytest.mark.db

NO_LIVE_EVENTS = {"cap": 2, "others": []}
"""A new account's live free events, as ``GET /me`` carries them."""


def _request_link(client: TestClient, outbox: Outbox, email: str) -> str:
    assert client.post("/auth/sign-in", json={"email": email}).status_code == 202
    return outbox.sign_in_token(email)


def _try_code(client: TestClient, email: str, code: str) -> Response:
    return client.post("/auth/sign-in/code", json={"email": email, "code": code})


def _wrong(code: str) -> str:
    """Another code than ``code``."""
    digits = code.replace(" ", "")
    return f"{(int(digits) + 1) % 1_000_000:06d}"


def _error(response: Response) -> tuple[int, str]:
    return response.status_code, response.json()["error"]["code"]


def test_sign_in_by_link_opens_a_cookie_session(client: TestClient, outbox: Outbox) -> None:
    token = _request_link(client, outbox, "ada@example.com")
    assert outbox.last_to("ada@example.com").subject == "Your Glassbowl sign-in code"
    assert "http://localhost:5173/sign-in?token=" in outbox.last_to("ada@example.com").body

    response = client.post("/auth/sign-in/complete", json={"token": token})
    assert response.status_code == 200
    assert response.json()["email"] == "ada@example.com"
    cookie = response.headers["set-cookie"].lower()
    assert "glassbowl_session=" in cookie
    assert "httponly" in cookie and "samesite=lax" in cookie

    assert client.get("/me").json() == {**response.json(), "live_events": NO_LIVE_EVENTS}


def test_session_cookie_is_secure_by_default(
    database_url: str, outbox: Outbox, clock: FakeClock
) -> None:
    assert AuthSettings().secure_cookies  # the default, whatever .env says locally
    auth = AuthSettings(secure_cookies=True, sign_in_code_key=TEST_SIGN_IN_CODE_KEY)
    settings = local_settings(database_url, auth=auth)
    app = create_app(settings, email_sender=outbox, clock=clock)
    with TestClient(app, headers={CLIENT_HEADER: "tests"}) as client:
        token = _request_link(client, outbox, "ada@example.com")
        response = client.post("/auth/sign-in/complete", json={"token": token})
    assert "; secure" in response.headers["set-cookie"].lower()


@pytest.mark.parametrize(
    ("auth", "app"),
    [
        (AuthSettings(secure_cookies=True), AppSettings()),
        (AuthSettings(secure_cookies=False), AppSettings(url="https://glassbowl.app")),
    ],
    ids=["secure cookies", "https app"],
)
def test_the_app_refuses_to_start_deployed_without_a_sign_in_code_key(
    auth: AuthSettings, app: AppSettings
) -> None:
    with pytest.raises(RuntimeError, match="GB_AUTH_SIGN_IN_CODE_KEY"):
        create_app(local_settings(auth=auth, app=app), email_sender=Outbox())
    local = AuthSettings(secure_cookies=False)  # locally, the development key stands in
    assert local.code_key() == LOCAL_SIGN_IN_CODE_KEY
    create_app(local_settings(auth=local), email_sender=Outbox())


def test_codes_are_stored_keyed_with_the_secret_not_as_a_plain_hash(
    client: TestClient, outbox: Outbox, database_url: str
) -> None:
    """A code has a million values: a hash anyone could compute from a database read alone would
    give it away at once."""
    _request_link(client, outbox, "ada@example.com")
    code = outbox.sign_in_code("ada@example.com").replace(" ", "")
    token_hash, code_hash = asyncio.run(_stored_hashes(database_url, "ada@example.com"))
    message = b"glassbowl sign-in code\x00" + token_hash + code.encode()
    key = TEST_SIGN_IN_CODE_KEY.get_secret_value().encode()
    assert code_hash == hmac.new(key, message, hashlib.sha256).digest()
    assert code_hash != hashlib.sha256(message).digest()
    other_key = hmac.new(LOCAL_SIGN_IN_CODE_KEY, message, hashlib.sha256).digest()
    assert code_hash != other_key


async def _stored_hashes(url: str, email: str) -> tuple[bytes, bytes]:
    engine = create_engine(url)
    async with create_sessionmaker(engine)() as session:
        row = (
            await session.execute(
                select(SignInToken.token_hash, SignInToken.code_hash).where(
                    SignInToken.email == email
                )
            )
        ).one()
    await engine.dispose()
    return row.token_hash, row.code_hash


def test_the_app_refuses_to_start_without_an_email_provider() -> None:
    with pytest.raises(RuntimeError, match="email provider"):
        create_app(local_settings())


def test_unsafe_requests_need_the_client_header(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    del ada.headers[CLIENT_HEADER]
    response = ada.post("/auth/sign-out")
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "missing_client_header"
    assert ada.get("/me").status_code == 200  # still signed in; reads don't need the header


def test_a_link_is_redeemed_once_even_concurrently(database_url: str) -> None:
    asyncio.run(_redeem_twice_at_once(database_url))


async def _redeem_twice_at_once(url: str) -> None:
    engine = create_engine(url)
    make_session = create_sessionmaker(engine)
    now = datetime(2027, 4, 1, 9, 0, tzinfo=UTC)
    token_hash = bytes(32)
    async with make_session() as session:
        await SignInTokenRepository(session).add(
            token_hash, bytes(32), "ada@example.com", now + timedelta(1)
        )
        await session.commit()

    async def redeem() -> str | None:
        async with make_session() as session:
            email = await SignInTokenRepository(session).use(token_hash, now)
            await session.commit()
            return email

    results = await asyncio.gather(*(redeem() for _ in range(8)))
    await engine.dispose()
    assert results.count("ada@example.com") == 1
    assert results.count(None) == 7


def test_emails_are_normalised_to_one_account(sign_in: SignIn) -> None:
    first = sign_in("Ada@Example.com ").get("/me").json()
    second = sign_in("ada@example.com").get("/me").json()
    assert first == second
    assert first["email"] == "ada@example.com"


def test_a_link_works_only_once(client: TestClient, outbox: Outbox) -> None:
    token = _request_link(client, outbox, "ada@example.com")
    assert client.post("/auth/sign-in/complete", json={"token": token}).status_code == 200
    response = client.post("/auth/sign-in/complete", json={"token": token})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "invalid_sign_in_link"


def test_a_link_expires(client: TestClient, outbox: Outbox, clock: FakeClock) -> None:
    token = _request_link(client, outbox, "ada@example.com")
    clock.advance(timedelta(minutes=15))
    response = client.post("/auth/sign-in/complete", json={"token": token})
    assert response.status_code == 401


def test_an_unknown_link_is_refused(client: TestClient) -> None:
    response = client.post("/auth/sign-in/complete", json={"token": "made-up"})
    assert response.json()["error"]["code"] == "invalid_sign_in_link"


def test_requesting_a_link_does_not_reveal_whether_an_account_exists(
    client: TestClient, sign_in: SignIn
) -> None:
    sign_in("ada@example.com")
    known = client.post("/auth/sign-in", json={"email": "ada@example.com"})
    unknown = client.post("/auth/sign-in", json={"email": "nobody@example.com"})
    assert (known.status_code, known.content) == (unknown.status_code, unknown.content)


def test_an_invalid_email_is_rejected(client: TestClient) -> None:
    assert client.post("/auth/sign-in", json={"email": "not-an-email"}).status_code == 422


def test_without_a_session_the_api_answers_401(client: TestClient) -> None:
    for response in (client.get("/me"), client.get("/events")):
        assert response.status_code == 401
        assert response.json()["error"]["code"] == "unauthenticated"


def test_sessions_expire(sign_in: SignIn, clock: FakeClock) -> None:
    ada = sign_in("ada@example.com")
    clock.advance(timedelta(days=30))
    assert ada.get("/me").status_code == 401


def test_signing_out_ends_the_session(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    stolen_cookie = ada.cookies["glassbowl_session"]
    assert ada.post("/auth/sign-out").status_code == 204
    assert ada.get("/me").status_code == 401
    ada.cookies.set("glassbowl_session", stolen_cookie)
    assert ada.get("/me").status_code == 401  # the session is gone server-side, not just the cookie


# Codes: the same email carries a code, which signs in as the link does.


def test_the_code_signs_in_once_and_spends_the_link(client: TestClient, outbox: Outbox) -> None:
    token = _request_link(client, outbox, "ada@example.com")
    code = outbox.sign_in_code("ada@example.com")

    response = _try_code(client, " Ada@Example.com", code)  # as written in the email: "481 203"
    assert response.status_code == 200
    assert response.json()["email"] == "ada@example.com"
    cookie = response.headers["set-cookie"].lower()
    assert "glassbowl_session=" in cookie and "httponly" in cookie
    assert client.get("/me").json() == {**response.json(), "live_events": NO_LIVE_EVENTS}

    assert _error(_try_code(client, "ada@example.com", code)) == (401, "sign_in_code_expired")
    link = client.post("/auth/sign-in/complete", json={"token": token})
    assert _error(link) == (401, "invalid_sign_in_link")


def test_the_link_spends_the_code(client: TestClient, outbox: Outbox) -> None:
    token = _request_link(client, outbox, "ada@example.com")
    code = outbox.sign_in_code("ada@example.com").replace(" ", "")  # run together works too
    assert client.post("/auth/sign-in/complete", json={"token": token}).status_code == 200
    assert _error(_try_code(client, "ada@example.com", code)) == (401, "sign_in_code_expired")


def test_signing_in_with_a_code_verifies_the_account(
    client: TestClient, outbox: Outbox, database_url: str
) -> None:
    _request_link(client, outbox, "ada@example.com")
    response = _try_code(client, "ada@example.com", outbox.sign_in_code("ada@example.com"))
    assert response.status_code == 200
    assert asyncio.run(_verified_at(database_url, "ada@example.com")) is not None


async def _verified_at(url: str, email: str) -> datetime | None:
    engine = create_engine(url)
    async with create_sessionmaker(engine)() as session:
        found = await session.scalar(select(Account.verified_at).where(Account.email == email))
    await engine.dispose()
    return found


def test_five_wrong_codes_spend_the_code_but_not_its_link(
    client: TestClient, outbox: Outbox
) -> None:
    token = _request_link(client, outbox, "ada@example.com")
    code = outbox.sign_in_code("ada@example.com")
    for left in range(CODE_ATTEMPTS - 1, 0, -1):
        response = _try_code(client, "ada@example.com", _wrong(code))
        assert _error(response) == (401, "wrong_sign_in_code")
        assert response.json()["error"]["details"] == {"attempts_left": left}
    assert _error(_try_code(client, "ada@example.com", _wrong(code))) == (
        401,
        "sign_in_code_spent",
    )

    assert _error(_try_code(client, "ada@example.com", code)) == (401, "sign_in_code_spent")
    link = client.post("/auth/sign-in/complete", json={"token": token})  # the link still works
    assert link.status_code == 200
    # The row is used now: its code is gone, not spent, like any used or replaced one.
    assert _error(_try_code(client, "ada@example.com", code)) == (401, "sign_in_code_expired")


def test_a_new_code_after_too_many_wrong_ones_starts_afresh(
    client: TestClient, outbox: Outbox
) -> None:
    _request_link(client, outbox, "ada@example.com")
    code = outbox.sign_in_code("ada@example.com")
    for _ in range(CODE_ATTEMPTS):
        _try_code(client, "ada@example.com", _wrong(code))
    assert _error(_try_code(client, "ada@example.com", code)) == (401, "sign_in_code_spent")

    _request_link(client, outbox, "ada@example.com")
    fresh = outbox.sign_in_code("ada@example.com")
    wrong = _try_code(client, "ada@example.com", _wrong(fresh))
    assert _error(wrong) == (401, "wrong_sign_in_code")
    assert wrong.json()["error"]["details"] == {"attempts_left": CODE_ATTEMPTS - 1}
    assert _try_code(client, "ada@example.com", fresh).status_code == 200


def test_a_replaced_code_with_its_tries_used_up_reads_as_expired(
    client: TestClient, outbox: Outbox
) -> None:
    """Only a live row's used-up code answers "spent": once it's replaced, it's just gone."""
    _request_link(client, outbox, "ada@example.com")
    code = outbox.sign_in_code("ada@example.com")
    for _ in range(CODE_ATTEMPTS):
        _try_code(client, "ada@example.com", _wrong(code))
    _request_link(client, outbox, "ada@example.com")  # replaces it
    newer = outbox.sign_in_token("ada@example.com")
    assert client.post("/auth/sign-in/complete", json={"token": newer}).status_code == 200
    assert _error(_try_code(client, "ada@example.com", code)) == (401, "sign_in_code_expired")


def test_the_right_code_on_the_last_try_still_signs_in(client: TestClient, outbox: Outbox) -> None:
    _request_link(client, outbox, "ada@example.com")
    code = outbox.sign_in_code("ada@example.com")
    for _ in range(CODE_ATTEMPTS - 1):
        _try_code(client, "ada@example.com", _wrong(code))
    assert _try_code(client, "ada@example.com", code).status_code == 200


def test_a_new_request_cancels_the_older_code_and_link(client: TestClient, outbox: Outbox) -> None:
    old_token = _request_link(client, outbox, "ada@example.com")
    old_code = outbox.sign_in_code("ada@example.com")
    new_token = _request_link(client, outbox, "ada@example.com")
    new_code = outbox.sign_in_code("ada@example.com")
    assert old_token != new_token

    old_link = client.post("/auth/sign-in/complete", json={"token": old_token})
    assert _error(old_link) == (401, "invalid_sign_in_link")
    if old_code != new_code:  # one in a million they're the same
        assert _error(_try_code(client, "ada@example.com", old_code))[1] == "wrong_sign_in_code"
    assert _try_code(client, "ada@example.com", new_code).status_code == 200


def test_a_code_works_only_with_its_own_address(client: TestClient, outbox: Outbox) -> None:
    _request_link(client, outbox, "ada@example.com")
    code = outbox.sign_in_code("ada@example.com")
    assert _error(_try_code(client, "ben@example.com", code)) == (401, "sign_in_code_expired")
    assert _try_code(client, "ada@example.com", code).status_code == 200


def test_a_code_expires_with_its_link(client: TestClient, outbox: Outbox, clock: FakeClock) -> None:
    _request_link(client, outbox, "ada@example.com")
    code = outbox.sign_in_code("ada@example.com")
    clock.advance(timedelta(minutes=15))
    assert _error(_try_code(client, "ada@example.com", code)) == (401, "sign_in_code_expired")


def test_trying_a_code_does_not_reveal_whether_an_account_exists(
    client: TestClient, sign_in: SignIn, outbox: Outbox
) -> None:
    sign_in("ada@example.com")  # an account, with no code waiting
    known = _try_code(client, "ada@example.com", "123456")
    unknown = _try_code(client, "nobody@example.com", "123456")
    assert (known.status_code, known.content) == (unknown.status_code, unknown.content)

    # With a code waiting, an account and a stranger are answered alike too.
    _request_link(client, outbox, "ada@example.com")
    _request_link(client, outbox, "nobody@example.com")
    ada = _try_code(client, "ada@example.com", _wrong(outbox.sign_in_code("ada@example.com")))
    nobody = _try_code(
        client, "nobody@example.com", _wrong(outbox.sign_in_code("nobody@example.com"))
    )
    assert (ada.status_code, ada.content) == (nobody.status_code, nobody.content)


@pytest.mark.parametrize("code", ["12345", "1234567", "12a456", "12 34 56", ""])
def test_a_malformed_code_is_rejected(client: TestClient, code: str) -> None:
    assert _try_code(client, "ada@example.com", code).status_code == 422


def test_concurrent_guesses_get_no_more_than_the_attempts_allowed(database_url: str) -> None:
    asyncio.run(_guess_at_once(database_url))


async def _guess_at_once(url: str) -> None:
    engine = create_engine(url)
    make_session = create_sessionmaker(engine)
    now = datetime(2027, 4, 1, 9, 0, tzinfo=UTC)
    async with make_session() as session:
        await SignInTokenRepository(session).add(
            bytes(32), bytes(32), "ada@example.com", now + timedelta(1)
        )
        await session.commit()

    async def guess() -> int:
        async with make_session() as session:
            tries = await SignInTokenRepository(session).try_code(
                "ada@example.com", now, CODE_ATTEMPTS
            )
            await asyncio.sleep(0.01)  # hold the row while "comparing"
            await session.commit()
            return len(tries)

    results = await asyncio.gather(*(guess() for _ in range(12)))
    await engine.dispose()
    assert sum(results) == CODE_ATTEMPTS


def test_concurrent_requests_for_one_address_leave_one_live_code(
    make_app: Callable[[], FastAPI],
    database_url: str,
    outbox: Outbox,
    clock: FakeClock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Each request cancels the address's live rows and adds its own: without a lock on the
    address, two at once both find nothing to cancel and both add one."""
    cancel_for = SignInTokenRepository.cancel_for

    async def slow_cancel_for(self: SignInTokenRepository, email: str, now: datetime) -> None:
        await cancel_for(self, email, now)
        await asyncio.sleep(0.05)  # widen the gap between cancelling and adding

    monkeypatch.setattr(SignInTokenRepository, "cancel_for", slow_cancel_for)
    app = make_app()
    asyncio.run(_request_twice_at_once(app, database_url, outbox, clock))
    assert len(outbox.messages) == 2


async def _request_twice_at_once(app: FastAPI, url: str, outbox: Outbox, clock: FakeClock) -> None:
    engine = create_engine(url)
    make_session = create_sessionmaker(engine)

    async def request(ip: str) -> None:
        async with make_session() as session:
            auth = AuthService(session, app.state.settings, outbox, clock, app.state.rate_limits)
            await auth.request_sign_in("ada@example.com", ip)

    await asyncio.gather(request("203.0.113.1"), request("203.0.113.2"))
    async with make_session() as session:
        live = await session.scalar(
            select(func.count()).where(
                SignInToken.email == "ada@example.com", SignInToken.used_at.is_(None)
            )
        )
    await engine.dispose()
    assert live == 1
