"""Request dependencies: settings, the clock, email, payments, rate limits, the signed-in
account, the client's address and the services."""

import hmac
from typing import Annotated

from fastapi import Cookie, Depends, Request

from glassbowl_server.clock import Clock
from glassbowl_server.config import Settings
from glassbowl_server.db import SessionDep
from glassbowl_server.draws.resolver import Resolver
from glassbowl_server.integrations.email import EmailSender
from glassbowl_server.integrations.payments import PaymentGateway
from glassbowl_server.models import Account
from glassbowl_server.rate_limits import RateLimits, ip_key
from glassbowl_server.services.accounts import AccountService
from glassbowl_server.services.auth import AuthService
from glassbowl_server.services.draws import Drand, DrawService
from glassbowl_server.services.events import EventService
from glassbowl_server.services.payments import CheckoutService, CheckoutStatusCache

SESSION_COOKIE = "glassbowl_session"


def get_settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


def get_clock(request: Request) -> Clock:
    clock: Clock = request.app.state.clock
    return clock


def get_email_sender(request: Request) -> EmailSender:
    sender: EmailSender = request.app.state.email_sender
    return sender


def get_payment_gateway(request: Request) -> PaymentGateway:
    gateway: PaymentGateway = request.app.state.payment_gateway
    return gateway


def get_checkout_statuses(request: Request) -> CheckoutStatusCache:
    statuses: CheckoutStatusCache = request.app.state.checkout_statuses
    return statuses


def get_rate_limits(request: Request) -> RateLimits:
    limits: RateLimits = request.app.state.rate_limits
    return limits


SettingsDep = Annotated[Settings, Depends(get_settings)]
ClockDep = Annotated[Clock, Depends(get_clock)]
EmailDep = Annotated[EmailSender, Depends(get_email_sender)]
PaymentGatewayDep = Annotated[PaymentGateway, Depends(get_payment_gateway)]
CheckoutStatusesDep = Annotated[CheckoutStatusCache, Depends(get_checkout_statuses)]
RateLimitsDep = Annotated[RateLimits, Depends(get_rate_limits)]
SessionCookie = Annotated[str | None, Cookie(alias=SESSION_COOKIE)]


def get_auth_service(
    session: SessionDep,
    settings: SettingsDep,
    email: EmailDep,
    clock: ClockDep,
    limits: RateLimitsDep,
) -> AuthService:
    return AuthService(session, settings, email, clock, limits)


AuthServiceDep = Annotated[AuthService, Depends(get_auth_service)]


async def get_current_account(auth: AuthServiceDep, session_token: SessionCookie = None) -> Account:
    return await auth.authenticate(session_token)


CurrentAccount = Annotated[Account, Depends(get_current_account)]


def get_event_service(  # noqa: PLR0913, PLR0917 - FastAPI binds the dependencies
    session: SessionDep,
    account: CurrentAccount,
    email: EmailDep,
    settings: SettingsDep,
    clock: ClockDep,
    limits: RateLimitsDep,
) -> EventService:
    return EventService(session, account, email, settings.app.url, clock, limits)


EventServiceDep = Annotated[EventService, Depends(get_event_service)]


EDGE_HEADER = "X-Glassbowl-Edge"


def client_ip(request: Request, settings: SettingsDep) -> str:
    """The key the client's address is counted under (``rate_limits.ip_key``), from the most
    trusted source that gives a valid address:

    1. ``client_ip_header`` (Cloudflare's), only on a request carrying ``edge_secret``;
    2. the last ``X-Forwarded-For`` entry, added by the platform's proxy, if trusted;
    3. the connection's own address."""
    candidates: list[str] = []
    if settings.proxy.client_ip_header and settings.proxy.edge_secret:
        sent = request.headers.get(EDGE_HEADER, "").encode()
        if hmac.compare_digest(sent, settings.proxy.edge_secret.get_secret_value().encode()):
            candidates.append(request.headers.get(settings.proxy.client_ip_header, ""))
    if settings.proxy.trust_forwarded_for:
        candidates.append(request.headers.get("X-Forwarded-For", "").rpartition(",")[2])
    candidates.append(request.client.host if request.client else "")
    for candidate in candidates:
        if key := ip_key(candidate):
            return key
    return "unknown"


ClientIp = Annotated[str, Depends(client_ip)]


def limit_uploads(account: CurrentAccount, limits: RateLimitsDep) -> None:
    """Count one list upload against the account's rate. It runs once the upload has arrived
    and before the event is looked up, so it spares the parsing, and refused ones count too."""
    limits.imports_per_account.hit(str(account.id))


UploadLimit = Depends(limit_uploads)


def get_draw_service(
    request: Request,
    session: SessionDep,
    events: EventServiceDep,
    clock: ClockDep,
    settings: SettingsDep,
) -> DrawService:
    resolver: Resolver = request.app.state.resolver
    drand = Drand(resolver.beacons, resolver.notify)
    return DrawService(session, events, clock, settings, drand, request.app.state.replays)


DrawServiceDep = Annotated[DrawService, Depends(get_draw_service)]


def get_account_service(
    session: SessionDep, events: EventServiceDep, clock: ClockDep
) -> AccountService:
    return AccountService(session, events, clock)


AccountServiceDep = Annotated[AccountService, Depends(get_account_service)]


def get_checkout_service(  # noqa: PLR0913, PLR0917 - FastAPI binds the dependencies
    session: SessionDep,
    events: EventServiceDep,
    gateway: PaymentGatewayDep,
    settings: SettingsDep,
    clock: ClockDep,
    statuses: CheckoutStatusesDep,
) -> CheckoutService:
    return CheckoutService(session, events, gateway, settings.app.url, clock, statuses=statuses)


CheckoutServiceDep = Annotated[CheckoutService, Depends(get_checkout_service)]
