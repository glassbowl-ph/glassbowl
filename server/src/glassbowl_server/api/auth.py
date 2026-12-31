"""Sign-in routes. The session lives in an HttpOnly cookie, never in JavaScript."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Response, status
from pydantic import AfterValidator, BaseModel, EmailStr, StringConstraints

from glassbowl_server.api.deps import (
    SESSION_COOKIE,
    AccountServiceDep,
    AuthServiceDep,
    ClientIp,
    CurrentAccount,
    EventServiceDep,
    SessionCookie,
    SettingsDep,
)
from glassbowl_server.api.events import LiveSlotsOut
from glassbowl_server.config import Settings
from glassbowl_server.services.auth import SignedIn

router = APIRouter(tags=["auth"])


class SignInRequest(BaseModel):
    email: EmailStr


class SignInCompletion(BaseModel):
    token: str


def _without_spaces(code: str) -> str:
    return code.replace(" ", "")


class SignInCode(BaseModel):
    email: EmailStr
    code: Annotated[
        str,
        StringConstraints(strip_whitespace=True, pattern=r"^[0-9]{3} ?[0-9]{3}$"),
        AfterValidator(_without_spaces),
    ]
    """Six digits, as the email shows them (``481 203``) or run together."""


class AccountOut(BaseModel):
    id: uuid.UUID
    email: str


@router.post("/auth/sign-in", status_code=status.HTTP_202_ACCEPTED)
async def request_sign_in(body: SignInRequest, auth: AuthServiceDep, ip: ClientIp) -> None:
    """Email a sign-in link and code. 202 whether or not the account exists. An inbox sent its
    share of emails lately gets 202 without another, since the recent ones are there; 429 once
    the IP, or everyone together, has asked too often."""
    await auth.request_sign_in(body.email, ip)


@router.post("/auth/sign-in/complete")
async def complete_sign_in(
    body: SignInCompletion, auth: AuthServiceDep, settings: SettingsDep, response: Response
) -> AccountOut:
    return _open_session(await auth.complete(body.token), settings, response)


@router.post("/auth/sign-in/code")
async def sign_in_with_code(
    body: SignInCode,
    auth: AuthServiceDep,
    settings: SettingsDep,
    ip: ClientIp,
    response: Response,
) -> AccountOut:
    """Sign in with the emailed code, as the link does. 401 ``wrong_sign_in_code`` (with
    ``attempts_left``), ``sign_in_code_spent`` after 5 tries, or ``sign_in_code_expired``; 429
    once the IP has tried too many codes."""
    return _open_session(
        await auth.complete_with_code(body.email, body.code, ip), settings, response
    )


def _open_session(signed_in: SignedIn, settings: Settings, response: Response) -> AccountOut:
    response.set_cookie(
        SESSION_COOKIE,
        signed_in.session_token,
        max_age=int(settings.auth.session_lifetime.total_seconds()),
        httponly=True,
        secure=settings.auth.secure_cookies,
        samesite="lax",
    )
    return AccountOut(id=signed_in.account.id, email=signed_in.account.email)


@router.post("/auth/sign-out", status_code=status.HTTP_204_NO_CONTENT)
async def sign_out(
    auth: AuthServiceDep, response: Response, session_token: SessionCookie = None
) -> None:
    if session_token:
        await auth.sign_out(session_token)
    response.delete_cookie(SESSION_COOKIE)


class MeOut(AccountOut):
    live_events: LiveSlotsOut
    """Free's live events of this account as an owner, so New event and the events list can say
    when both are taken before a draft gets as far as the lock."""


@router.get("/me")
async def me(account: CurrentAccount, events: EventServiceDep) -> MeOut:
    slots = await events.live_slots()
    return MeOut(id=account.id, email=account.email, live_events=LiveSlotsOut.of(slots))


class AccountDeletion(BaseModel):
    confirm: str
    """The account's email address, typed again."""


@router.delete("/me", status_code=status.HTTP_204_NO_CONTENT)
async def delete_account(
    body: AccountDeletion, accounts: AccountServiceDep, response: Response
) -> None:
    """Delete the signed-in account. Events it owns stay as public records, without their
    private columns or operators. 422 unless ``confirm`` is the account's email address."""
    await accounts.delete(body.confirm)
    response.delete_cookie(SESSION_COOKIE)
