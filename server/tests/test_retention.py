"""Deleting private columns after the event: when it falls due, the sweep, and what survives."""

import asyncio
import datetime as dt
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from app_settings import local_settings
from drawing import add_round, frozen_event, revealed, vector_csv
from fakes import FakeBeacons, FakeClock, Outbox, SignIn
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from glassbowl_draw.merkle import entry_leaf_from_hash, merkle_root
from glassbowl_draw.raffle import Entry as DrawEntry
from glassbowl_draw.raffle import replay_json
from glassbowl_server.api.csrf import CLIENT_HEADER
from glassbowl_server.app import create_app
from glassbowl_server.db import create_engine, create_sessionmaker
from glassbowl_server.models import Entry, Event
from glassbowl_server.rules.retention import deletion_due
from glassbowl_server.services.retention import RetentionSweep

LONDON = ZoneInfo("Europe/London")


def _event(**fields: Any) -> Event:
    values: dict[str, Any] = {
        "date": None,
        "time_zone": None,
        "frozen_at": None,
        "retention_days": 30,
    }
    return Event(**(values | fields))


# When it falls due.


def test_nothing_is_due_for_an_event_that_isnt_over() -> None:
    last = datetime(2027, 3, 1, tzinfo=UTC)
    assert deletion_due(_event(), last) is None


def test_due_n_days_after_the_event_day_ends_in_its_time_zone() -> None:
    event = _event(date=dt.date(2027, 3, 14), time_zone="Europe/London", retention_days=30)
    last = datetime(2027, 3, 14, 20, tzinfo=UTC)
    assert deletion_due(event, last) == datetime(2027, 4, 14, tzinfo=LONDON)


def test_draws_past_the_date_push_it_back() -> None:
    event = _event(date=dt.date(2027, 3, 14), time_zone="Asia/Manila", retention_days=7)
    # 17:30 UTC on 20 March is already 21 March in Manila.
    last = datetime(2027, 3, 20, 17, 30, tzinfo=UTC)
    assert deletion_due(event, last) == datetime(2027, 3, 29, tzinfo=ZoneInfo("Asia/Manila"))


def test_without_a_date_a_frozen_list_counts_from_its_last_record_in_utc() -> None:
    frozen = datetime(2027, 3, 1, 9, tzinfo=UTC)
    event = _event(frozen_at=frozen, retention_days=0)
    assert deletion_due(event, frozen + timedelta(hours=3)) == datetime(2027, 3, 2, tzinfo=UTC)


# Running only while the app is in use.


class _CountingSweep(RetentionSweep):
    runs = 0

    async def sweep(self) -> int:
        self.runs += 1
        return 0


def test_a_sweep_runs_at_most_once_per_interval() -> None:
    clock = FakeClock()

    async def scenario() -> int:
        sweep = _CountingSweep(None, clock, timedelta(hours=1))  # type: ignore[arg-type]
        for _ in range(3):
            sweep.poke()
            await asyncio.sleep(0)
        clock.advance(timedelta(minutes=59))
        sweep.poke()
        await asyncio.sleep(0)
        clock.advance(timedelta(minutes=1))
        sweep.poke()
        await asyncio.sleep(0)
        await sweep.stop()
        return sweep.runs

    assert asyncio.run(scenario()) == 2


@pytest.mark.db
def test_only_requests_that_use_the_database_start_a_sweep(
    database_url: str, clock: FakeClock, outbox: Outbox
) -> None:
    settings = local_settings(database_url)
    app = create_app(settings, email_sender=outbox, clock=clock)
    with TestClient(app, headers={CLIENT_HEADER: "tests"}) as client:
        sweep: RetentionSweep = app.state.retention
        assert client.get("/health").status_code == 200
        assert sweep.last_started is None  # the keep-alive ping never reaches Postgres
        assert client.post("/auth/sign-in", json={"email": "ada@example.com"}).status_code == 202
        assert sweep.last_started == clock.now


# The sweep.


def _sweep(client: TestClient, clock: FakeClock) -> int:
    assert client.portal is not None
    sweep = RetentionSweep(client.app.state.sessionmaker, clock, timedelta(hours=1))  # type: ignore[attr-defined]
    return client.portal.call(sweep.sweep)


def _import(client: TestClient, event_id: str) -> None:
    response = client.post(
        f"/events/{event_id}/entries/import",
        files={"file": ("list.csv", vector_csv())},
        data={"id_column": "id", "label_column": "name"},
    )
    assert response.status_code == 200, response.text


def _labels(client: TestClient, event_id: str) -> list[str]:
    return [e["label"] for e in client.get(f"/events/{event_id}/entries").json()["entries"]]


async def _stored(url: str, event_id: str) -> list[tuple[str, str | None, Any, str]]:
    engine = create_engine(url)
    async with create_sessionmaker(engine)() as session:
        rows = await session.execute(
            select(Entry.public_id, Entry.label, Entry.private, Entry.private_hash)
            .where(Entry.event_id == uuid.UUID(event_id))
            .order_by(Entry.position)
        )
        stored = [tuple(row) for row in rows]
    await engine.dispose()
    return stored  # type: ignore[return-value]


@pytest.mark.db
def test_private_columns_go_when_due_and_the_bundle_still_verifies(
    sign_in: SignIn,
    make_app: Any,
    database_url: str,
    clock: FakeClock,
    beacons: FakeBeacons,
) -> None:
    ada = sign_in("ada@example.com")
    body = {"name": "Spring fair", "date": "2027-04-01", "time_zone": "Europe/London"}
    event_id = ada.post("/events", json=body | {"retention_days": 7}).json()["id"]
    frozen_event(ada, event_id)
    add_round(ada, event_id, winners=2, batch_size=2)
    revealed(ada, clock, beacons, event_id)
    named = _labels(ada, event_id)
    before = asyncio.run(_stored(database_url, event_id))
    bundle = ada.get(f"/public/events/{event_id}/bundle").content

    # Not yet: the event's day plus 7 days hasn't ended in London.
    clock.now = datetime(2027, 4, 8, 22, 59, tzinfo=UTC)
    assert _sweep(ada, clock) == 0
    assert _labels(ada, event_id) == named

    clock.now = datetime(2027, 4, 8, 23, 0, tzinfo=UTC)  # midnight in London (BST)
    assert _sweep(ada, clock) == 1
    after = asyncio.run(_stored(database_url, event_id))
    assert [(public_id, label, private) for public_id, label, private, _ in after] == [
        (public_id, None, None) for public_id, *_ in before
    ]
    assert [row[3] for row in after] == [row[3] for row in before]  # private hashes kept
    assert _labels(ada, event_id) == [row[0] for row in before]  # IDs shown instead
    event = ada.get(f"/events/{event_id}").json()
    assert datetime.fromisoformat(event["private_deleted_at"]) == clock.now
    assert _sweep(ada, clock) == 0  # done once

    # A fresh server (nothing cached) serves the same bundle, byte for byte, and it still
    # replays to the same winners from the kept hashes.
    with TestClient(make_app(), headers={CLIENT_HEADER: "tests"}) as fresh:
        served = fresh.get(f"/public/events/{event_id}/bundle")
    assert served.content == bundle
    parsed = served.json()
    listed = parsed["entries"]["list"]
    leaves = [entry_leaf_from_hash(e["id"], e["privateHash"]) for e in listed]
    assert merkle_root(leaves).hex() == parsed["entries"]["poolRoot"]
    entries = [DrawEntry(e["id"], private_hash=e["privateHash"]) for e in listed]
    replayed = replay_json(parsed["raffleId"], entries, parsed["draws"])
    assert [b.winners for b in replayed] == [b["winners"] for b in parsed["batches"]]
    winners = ada.get(f"/events/{event_id}/rounds/1").json()["batches"][0]["winners"]
    assert all(w["label"] == w["id"] for w in winners)


@pytest.mark.db
def test_a_new_import_is_deleted_in_its_turn(
    sign_in: SignIn, database_url: str, clock: FakeClock
) -> None:
    ada = sign_in("ada@example.com")
    body = {"name": "Spring fair", "date": "2027-04-01", "retention_days": 0}
    event_id = ada.post("/events", json=body).json()["id"]
    _import(ada, event_id)
    clock.advance(timedelta(days=2))
    assert _sweep(ada, clock) == 1
    assert ada.get(f"/events/{event_id}").json()["private_deleted_at"] is not None

    # The organiser imports again: kept until the next sweep, which deletes it once more.
    _import(ada, event_id)
    assert ada.get(f"/events/{event_id}").json()["private_deleted_at"] is None
    assert any(label is not None for _, label, *_ in asyncio.run(_stored(database_url, event_id)))
    clock.advance(timedelta(days=1))
    assert _sweep(ada, clock) == 1
    assert all(label is None for _, label, *_ in asyncio.run(_stored(database_url, event_id)))


@pytest.mark.db
def test_an_undated_draft_is_never_swept(sign_in: SignIn, clock: FakeClock) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Someday", "retention_days": 0}).json()["id"]
    _import(ada, event_id)
    clock.advance(timedelta(days=400))
    assert _sweep(ada, clock) == 0


class _MovedMeanwhile(RetentionSweep):
    """A sweep during which the organiser moves the event's date later, after the due events
    are read and before they're deleted."""

    seen: tuple[uuid.UUID, ...] = ()

    async def due(self, now: datetime) -> list[uuid.UUID]:
        due = await super().due(now)
        self.seen = tuple(due)
        async with self.sessionmaker() as session:
            await session.execute(update(Event).values(date=dt.date(2027, 12, 1)))
            await session.commit()
        return due


@pytest.mark.db
def test_a_change_made_while_sweeping_is_seen_before_deleting(
    sign_in: SignIn, database_url: str, clock: FakeClock
) -> None:
    ada = sign_in("ada@example.com")
    body = {"name": "Spring fair", "date": "2027-04-01", "retention_days": 0}
    event_id = ada.post("/events", json=body).json()["id"]
    _import(ada, event_id)
    clock.advance(timedelta(days=2))
    assert ada.portal is not None
    sweep = _MovedMeanwhile(ada.app.state.sessionmaker, clock, timedelta(hours=1))  # type: ignore[attr-defined]
    assert ada.portal.call(sweep.sweep) == 0
    assert sweep.seen == (uuid.UUID(event_id),)  # due when read, not by the time it was deleted
    assert ada.get(f"/events/{event_id}").json()["private_deleted_at"] is None
    assert any(label is not None for _, label, *_ in asyncio.run(_stored(database_url, event_id)))


@pytest.mark.db
def test_a_list_whose_names_are_gone_cant_be_frozen_until_imported_again(
    sign_in: SignIn, clock: FakeClock
) -> None:
    ada = sign_in("ada@example.com")
    body = {"name": "Spring fair", "date": "2027-04-01", "retention_days": 0}
    event_id = ada.post("/events", json=body).json()["id"]
    _import(ada, event_id)
    add_round(ada, event_id)
    clock.advance(timedelta(days=2))
    assert _sweep(ada, clock) == 1
    refused = ada.post(f"/events/{event_id}/entries/freeze")
    assert refused.status_code == 409, refused.text
    assert "import the list again" in refused.json()["error"]["message"]
    _import(ada, event_id)
    assert ada.post(f"/events/{event_id}/entries/freeze").status_code == 200


# Setting it.


@pytest.mark.db
def test_the_organiser_sets_how_long_private_columns_are_kept(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    created = ada.post("/events", json={"name": "Gala"}).json()
    assert (created["retention_days"], created["private_deleted_at"]) == (30, None)
    event_id = created["id"]
    head = ada.get(f"/events/{event_id}/audit/head").json()

    assert (
        ada.patch(f"/events/{event_id}", json={"retention_days": 7}).json()["retention_days"] == 7
    )
    assert ada.get(f"/events/{event_id}/audit/head").json() == head  # not in the public log
    for bad in (-1, 366, None, "7", 7.5):
        response = ada.patch(f"/events/{event_id}", json={"retention_days": bad})
        assert response.status_code == 422, bad
    assert ada.get(f"/events/{event_id}").json()["retention_days"] == 7
