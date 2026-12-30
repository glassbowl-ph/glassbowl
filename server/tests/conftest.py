"""Server test fixtures. Tests marked ``db`` need Postgres at TEST_DATABASE_URL.

``just db-up`` starts one (with a ``glassbowl_test`` database); without the variable those tests
are skipped, unless TEST_REQUIRE_DB is set, as in CI, where a skip is a failure.
"""

import asyncio
import os
import re
from collections.abc import Callable, Iterator
from datetime import timedelta
from pathlib import Path
from typing import Protocol

import pytest
from alembic import command
from alembic.config import Config
from app_settings import local_settings
from fakes import FakeBeacons, FakeClock, FakeGateway, Outbox, SignIn
from fastapi import FastAPI
from fastapi.testclient import TestClient
from polar_events import WEBHOOK_SECRET
from sqlalchemy import make_url, text

from glassbowl_server.api.csrf import CLIENT_HEADER
from glassbowl_server.app import create_app
from glassbowl_server.config import LiveSettings, PolarSettings
from glassbowl_server.db import Base, create_engine

SERVER_DIR = Path(__file__).parents[1]
CLIENT_HEADERS = {CLIENT_HEADER: "tests"}
TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
REQUIRE_DB = bool(os.environ.get("TEST_REQUIRE_DB"))


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    if TEST_DATABASE_URL:
        return
    if REQUIRE_DB:
        raise pytest.UsageError("TEST_REQUIRE_DB is set but TEST_DATABASE_URL isn't")
    skip = pytest.mark.skip(reason="set TEST_DATABASE_URL (see `just db-up`)")
    for item in items:
        if "db" in item.keywords:
            item.add_marker(skip)


@pytest.fixture
def alembic_config() -> Config:
    return Config(SERVER_DIR / "alembic.ini")


def _app_test_login() -> str:
    """The restricted login the tests connect as, named in TEST_APP_LOGIN."""
    name = os.environ.get("TEST_APP_LOGIN", "")
    if not re.fullmatch(r"[a-z_][a-z0-9_]{0,62}", name):
        raise pytest.UsageError("set TEST_APP_LOGIN to a lowercase Postgres role name")
    return name


@pytest.fixture(scope="session")
def migrated_database_url() -> str:
    """The test database, migrated, as its owner (a superuser in Compose and CI)."""
    assert TEST_DATABASE_URL
    config = Config(SERVER_DIR / "alembic.ini")
    config.set_main_option("sqlalchemy.url", TEST_DATABASE_URL)
    command.upgrade(config, "head")
    asyncio.run(_ensure_app_login(TEST_DATABASE_URL, _app_test_login()))
    return TEST_DATABASE_URL


async def _ensure_app_login(owner_url: str, login: str) -> None:
    """A login in the ``glassbowl_app`` role, as production's app login is."""
    engine = create_engine(owner_url)
    async with engine.begin() as connection:
        exists = await connection.scalar(
            text("SELECT 1 FROM pg_roles WHERE rolname = :name"), {"name": login}
        )
        if not exists:  # the name was checked against a strict pattern above
            await connection.execute(text(f"CREATE ROLE {login} LOGIN IN ROLE glassbowl_app"))
    await engine.dispose()


async def _truncate(owner_url: str) -> None:
    engine = create_engine(owner_url)
    tables = ", ".join(table.name for table in Base.metadata.sorted_tables)
    async with engine.begin() as connection:
        # Replica mode skips ordinary triggers, including the audit log's guard. Superuser only.
        await connection.execute(text("SET LOCAL session_replication_role = replica"))
        await connection.execute(text(f"TRUNCATE {tables} CASCADE"))
    await engine.dispose()


@pytest.fixture
def owner_database_url(migrated_database_url: str) -> str:
    """A migrated, empty test database, connecting as its owner (privileged)."""
    asyncio.run(_truncate(migrated_database_url))
    return migrated_database_url


@pytest.fixture
def database_url(owner_database_url: str) -> str:
    """The same empty database, connecting as the app does: a member of ``glassbowl_app``."""
    # The test databases trust connections (Compose and CI), so the login has no password.
    url = make_url(owner_database_url).set(username=_app_test_login(), password=None)
    return url.render_as_string(hide_password=False)


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def outbox() -> Outbox:
    return Outbox()


@pytest.fixture
def beacons() -> FakeBeacons:
    return FakeBeacons()


@pytest.fixture
def payment_gateway(clock: FakeClock) -> FakeGateway:
    return FakeGateway(clock)


NO_VERSION_CACHE = LiveSettings(version_cache_ttl=timedelta(0))
"""Tests see every change at once, unless they test the cache."""

HELD_VERSION_CACHE = LiveSettings(version_cache_ttl=timedelta(minutes=1))
"""Long enough that only forgetting, never expiry, moves a cached version during a test."""


class MakeApp(Protocol):
    def __call__(self, live: LiveSettings = NO_VERSION_CACHE) -> FastAPI: ...


@pytest.fixture
def make_app(
    database_url: str,
    clock: FakeClock,
    outbox: Outbox,
    beacons: FakeBeacons,
    payment_gateway: FakeGateway,
) -> MakeApp:
    """Apps for the test database. The resolver doesn't run on its own: tests call it."""

    def make(live: LiveSettings = NO_VERSION_CACHE) -> FastAPI:
        settings = local_settings(
            database_url, live=live, polar=PolarSettings(webhook_secret=WEBHOOK_SECRET)
        )
        return create_app(
            settings,
            email_sender=outbox,
            clock=clock,
            beacon_source=beacons,
            payment_gateway=payment_gateway,
        )

    return make


@pytest.fixture
def client(make_app: MakeApp) -> Iterator[TestClient]:
    with TestClient(make_app(), headers=CLIENT_HEADERS) as client:
        yield client


def _signed_in_clients(make: Callable[[], FastAPI], outbox: Outbox) -> Iterator[SignIn]:
    clients: list[TestClient] = []

    def sign_in(email: str) -> TestClient:
        client = TestClient(make(), headers=CLIENT_HEADERS).__enter__()
        clients.append(client)
        assert client.post("/auth/sign-in", json={"email": email}).status_code == 202
        token = outbox.sign_in_token(email.strip().lower())
        assert client.post("/auth/sign-in/complete", json={"token": token}).status_code == 200
        return client

    yield sign_in
    for client in clients:
        client.__exit__(None, None, None)


@pytest.fixture
def sign_in(make_app: MakeApp, outbox: Outbox) -> Iterator[SignIn]:
    """``sign_in(email)``: a client of its own (its own cookie jar and app), signed in as
    ``email``."""
    yield from _signed_in_clients(make_app, outbox)


@pytest.fixture
def held_sign_in(make_app: MakeApp, outbox: Outbox) -> Iterator[SignIn]:
    """Like ``sign_in``, but each app holds the public version for a minute. Each client has its
    own app and caches, so a test acts and polls through one client."""
    yield from _signed_in_clients(lambda: make_app(HELD_VERSION_CACHE), outbox)
