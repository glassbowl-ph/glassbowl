"""The FastAPI application factory. Run with ``just serve``."""

import asyncio
import contextlib
import logging
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from glassbowl_server import cpu
from glassbowl_server.api import auth, entries, events, health, live, logos, payments, rounds
from glassbowl_server.api.body_limit import BodySizeLimit
from glassbowl_server.api.cache_control import NoStoreByDefault
from glassbowl_server.api.cors import install_cors
from glassbowl_server.api.csrf import require_client_header
from glassbowl_server.api.memory_log import log_memory_after_changes
from glassbowl_server.clock import Clock, system_clock
from glassbowl_server.config import Settings
from glassbowl_server.db import AfterLogged, create_engine, create_sessionmaker
from glassbowl_server.draws.beacons import BeaconSource, DrandBeaconSource, FixtureBeaconSource
from glassbowl_server.draws.replays import Replays
from glassbowl_server.draws.resolver import Resolver
from glassbowl_server.entries.parsing import MAX_FILE_BYTES
from glassbowl_server.errors import install_error_handlers, report_unexpected_errors
from glassbowl_server.integrations.email import EmailSender, LogEmailSender, ResendEmailSender
from glassbowl_server.integrations.payments import NoGateway, PaymentGateway, PolarGateway
from glassbowl_server.live.broker import Broker, connect_args
from glassbowl_server.live.caches import ResultCache, VersionCache
from glassbowl_server.rate_limits import RateLimiter, RateLimits
from glassbowl_server.services.bundle import BundleCaches
from glassbowl_server.services.payments import CheckoutStatusCache
from glassbowl_server.services.retention import RetentionSweep

logger = logging.getLogger(__name__)

MAX_REQUEST_BYTES = MAX_FILE_BYTES + 64 * 1024
"""The largest upload plus room for the multipart framing and form fields."""


def _add_public_caches(app: FastAPI, settings: Settings) -> None:
    version_ttl = settings.live.version_cache_ttl.total_seconds()
    app.state.versions = VersionCache(version_ttl)
    app.state.results = ResultCache[bytes]()
    app.state.replays = Replays()
    app.state.bundles = BundleCaches(latest=VersionCache(version_ttl))


def _cached_versions_forgetter(app: FastAPI) -> AfterLogged:
    """Drops an event's cached public version and newest bundle once a change to it commits."""

    def forget(event_id: uuid.UUID) -> None:
        app.state.versions.forget(event_id)
        app.state.bundles.latest.forget(event_id)

    return forget


def create_app(
    settings: Settings | None = None,
    *,
    email_sender: EmailSender | None = None,
    clock: Clock = system_clock,
    beacon_source: BeaconSource | None = None,
    payment_gateway: PaymentGateway | None = None,
) -> FastAPI:
    settings = settings or Settings()
    _require_sign_in_code_key(settings)
    _show_info_logs()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        cpu.warm_up()
        engine = create_engine(str(settings.database.url))
        app.state.engine = engine
        app.state.sessionmaker = create_sessionmaker(
            engine, after_logged=_cached_versions_forgetter(app)
        )
        app.state.resolver = Resolver(
            app.state.sessionmaker,
            beacon_source or _default_beacon_source(settings, clock),
            clock,
            settings,
            app.state.replays,
        )
        if settings.retention.enabled:
            app.state.retention = RetentionSweep(
                app.state.sessionmaker, clock, settings.retention.sweep_every
            )
        listen_url = settings.database.listen_url or settings.database.url
        app.state.broker = Broker(connect_args(str(listen_url)))
        task = (
            asyncio.create_task(app.state.resolver.run())
            if settings.draws.resolver_enabled
            else None
        )
        yield
        if task is not None:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
        if settings.retention.enabled:
            await app.state.retention.stop()
        await app.state.broker.close()
        if owns_email_sender and isinstance(app.state.email_sender, ResendEmailSender):
            await app.state.email_sender.close()  # it opens again on the next run's first send
        if owns_payment_gateway and isinstance(app.state.payment_gateway, PolarGateway):
            await app.state.payment_gateway.close()  # likewise
        await engine.dispose()

    app = FastAPI(title="Glassbowl", lifespan=lifespan)
    app.state.settings = settings
    owns_email_sender = email_sender is None  # an injected one is the caller's to close
    app.state.email_sender = email_sender or _default_email_sender(settings)
    app.state.clock = clock
    owns_payment_gateway = payment_gateway is None
    app.state.payment_gateway = payment_gateway or _default_payment_gateway(settings)
    app.state.checkout_statuses = CheckoutStatusCache(app.state.payment_gateway, clock)
    _add_public_caches(app, settings)
    app.state.rate_limits = RateLimits(
        sign_in_per_email=RateLimiter("sign-in links", settings.limits.sign_in_per_email, clock),
        sign_in_per_ip=RateLimiter("sign-in requests", settings.limits.sign_in_per_ip, clock),
        sign_in_overall=RateLimiter("sign-in links", settings.limits.sign_in_overall, clock),
        sign_in_codes_per_ip=RateLimiter(
            "sign-in codes", settings.limits.sign_in_codes_per_ip, clock
        ),
        imports_per_account=RateLimiter("uploads", settings.limits.imports_per_account, clock),
    )
    _install_middleware(app, settings)
    app.include_router(health.router)
    app.include_router(auth.router)
    app.include_router(events.router)
    app.include_router(entries.router)
    app.include_router(rounds.router)
    app.include_router(live.router)
    app.include_router(payments.router)
    app.include_router(logos.router)
    return app


def _install_middleware(app: FastAPI, settings: Settings) -> None:
    """The error handlers and the middleware, innermost first."""
    install_error_handlers(app)
    app.middleware("http")(report_unexpected_errors)  # innermost: inside CORS, around the routes
    app.middleware("http")(require_client_header)
    app.middleware("http")(log_memory_after_changes)  # after the CSRF check: refused ones too
    # Added after the CSRF check, so it runs before it, routing and any form parsing.
    app.add_middleware(BodySizeLimit, max_bytes=MAX_REQUEST_BYTES)
    app.add_middleware(NoStoreByDefault)  # around the 413 too: nothing uncacheable is cached
    install_cors(app, settings)  # outermost of all


def _show_info_logs() -> None:
    """Print the server's info lines (memory after each change, ignored orders) as well as its
    warnings, on stderr, where Render's log shows them. Python prints only warnings when the root
    logger has no handler, as under uvicorn. Where something has set up logging (pytest's log
    capture, say), it adds no handler of its own."""
    package = logging.getLogger("glassbowl_server")
    package.setLevel(logging.INFO)
    if not logging.getLogger().handlers and not package.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(levelname)s %(name)s: %(message)s"))
        package.addHandler(handler)


def _require_sign_in_code_key(settings: Settings) -> None:
    # Without it, codes would be keyed with the public development key.
    if settings.auth.sign_in_code_key is None and settings.looks_deployed:
        raise RuntimeError(
            "GB_AUTH_SIGN_IN_CODE_KEY isn't set: set it to a random secret, or set"
            " GB_AUTH_SECURE_COOKIES=false and serve the app over plain HTTP for local development"
        )


def _default_email_sender(settings: Settings) -> EmailSender:
    if settings.email.resend_api_key:
        return ResendEmailSender(
            settings.email.resend_api_key.get_secret_value(), settings.email.sender
        )
    if settings.email.log_only:
        return LogEmailSender()
    raise RuntimeError(
        "no email provider is configured: set GB_EMAIL_RESEND_API_KEY, or"
        " GB_EMAIL_LOG_ONLY=true for local development"
    )


def _default_payment_gateway(settings: Settings) -> PaymentGateway:
    polar = settings.polar
    if polar.access_token and polar.event_pass_product:
        return PolarGateway(
            polar.access_token.get_secret_value(), polar.event_pass_product, polar.server
        )
    logger.warning("Polar isn't configured: the Event Pass can't be bought on this server")
    return NoGateway()


def _default_beacon_source(settings: Settings, clock: Clock) -> BeaconSource:
    if settings.draws.fixture_beacons:
        logger.warning("drawing against FIXTURE beacons: predictable, for local development only")
        return FixtureBeaconSource(clock)
    return DrandBeaconSource()
