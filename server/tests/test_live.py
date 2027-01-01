"""Live updates: the console's stream and the public version, index and results."""

import asyncio
import json
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

import pytest
from drawing import add_round, at, audit_records, draw, frozen_event, resolve, revealed, wait_for
from fakes import FakeBeacons, FakeClock, SignIn
from fastapi import FastAPI
from fastapi.testclient import TestClient
from paid import paid_event
from sqlalchemy import event

from glassbowl_server.db import create_engine, create_sessionmaker
from glassbowl_server.live.caches import VersionCache
from glassbowl_server.repositories.audit import AuditRepository
from glassbowl_server.services.live import stream_records

pytestmark = pytest.mark.db


def _head(database_url: str, event_id: str) -> int:
    return len(asyncio.run(audit_records(database_url, event_id)))


def _public(client: TestClient, event_id: str) -> dict[str, Any]:
    """The current public index, following the version endpoint as a phone would."""
    version = client.get(f"/public/events/{event_id}/version").json()
    index: dict[str, Any] = client.get(version["index"]).json()
    return index


def test_the_stream_delivers_records_in_order_as_they_are_committed(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    head = _head(database_url, event_id)
    app: Any = ada.app
    assert ada.portal is not None
    received: list[tuple[int, str]] = []

    async def listen(count: int, after: int) -> None:
        state = app.state
        records = stream_records(state.sessionmaker, state.broker, uuid.UUID(event_id), after)
        async for record in records:
            received.append((record.seq, record.type))
            if len(received) == count:
                return

    live = ada.portal.start_task_soon(listen, 4, head)
    wait_for(lambda: app.state.broker.listening)
    add_round(ada, event_id)
    batch = draw(ada, event_id)
    clock.now = at(batch["beacon_round"])
    beacons.publish(batch["beacon_round"], bytes(32))
    assert resolve(ada) == 1  # logged by the resolver, not a request
    ada.patch(f"/events/{event_id}", json={"name": "Spring fair (final)"})
    live.result(timeout=10)

    assert [seq for seq, _ in received] == list(range(head + 1, head + 5))
    assert [kind for _, kind in received] == [
        "round.configured",
        "draw.commit",
        "draw.reveal",
        "event.renamed",
    ]
    wait_for(lambda: not app.state.broker.listening)  # no console, no LISTEN connection

    # A reconnecting console resumes after the last record it saw.
    received.clear()
    ada.portal.call(listen, 2, head + 2)
    assert [seq for seq, _ in received] == [head + 3, head + 4]


def _messages(response: Any, count: int) -> list[dict[str, str]]:
    """The first ``count`` SSE messages of a streamed response (pings have no id)."""
    messages: list[dict[str, str]] = []
    message: dict[str, str] = {}
    for line in response.iter_lines():
        if line:
            field, _, value = line.partition(":")
            message[field] = value.strip()
            continue
        if "id" in message:
            messages.append(message)
        message = {}
        if len(messages) == count:
            break
    return messages


def test_the_stream_endpoint_sends_each_record_with_its_seq_as_the_id(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id)
    head = _head(database_url, event_id)
    engine: Any = ada.app.state.engine  # type: ignore[attr-defined]
    url = f"/events/{event_id}/stream"
    with ada.stream("GET", f"{url}?after={head - 2}") as response:
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/event-stream")
        messages = _messages(response, 2)
        # Waiting for the next record, the stream holds no pooled connection.
        assert engine.sync_engine.pool.checkedout() == 0
    assert [int(m["id"]) for m in messages] == [head - 1, head]
    assert messages[-1]["event"] == "round.configured"
    assert json.loads(messages[-1]["data"])["seq"] == head

    # A reconnecting browser's Last-Event-ID wins over the URL's ?after.
    with ada.stream("GET", f"{url}?after=0", headers={"Last-Event-ID": str(head - 1)}) as response:
        assert [int(m["id"]) for m in _messages(response, 1)] == [head]

    assert client.get(url).status_code == 401
    bob = sign_in("bob@example.com")
    assert bob.get(f"/events/{event_id}/stream").status_code == 404


def test_a_removed_operators_stream_ends_at_their_removal(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    cy_id, dee_id = (
        ada.post(f"/events/{event_id}/operators", json={"email": email}).json()["account_id"]
        for email in ("cy@example.com", "dee@example.com")
    )
    cy = sign_in("cy@example.com")
    head = _head(database_url, event_id)
    broker: Any = cy.app.state.broker  # type: ignore[attr-defined]
    with cy.stream("GET", f"/events/{event_id}/stream?after={head}") as response:
        wait_for(lambda: broker.listening)
        for removed in (dee_id, cy_id):  # someone else's removal doesn't end Cy's stream
            assert ada.delete(f"/events/{event_id}/operators/{removed}").status_code == 204
        messages = _messages(response, 3)  # returns early: the stream ends after two
    removals = [json.loads(m["data"])["payload"]["account"] for m in messages]
    assert removals == [dee_id, cy_id]
    wait_for(lambda: not broker.listening)  # closed at once: no LISTEN connection left open
    assert cy.get(f"/events/{event_id}/stream").status_code == 404


def test_the_version_answers_304_until_it_moves(
    sign_in: SignIn, client: TestClient, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id)
    url = f"/public/events/{event_id}/version"
    first = client.get(url)  # no account needed
    assert first.status_code == 200
    assert first.headers["cache-control"] == "no-cache"
    etag = first.headers["etag"]
    unchanged = client.get(url, headers={"If-None-Match": etag})
    assert (unchanged.status_code, unchanged.content) == (304, b"")
    assert unchanged.headers["etag"] == etag

    revealed(ada, clock, beacons, event_id)
    moved = client.get(url, headers={"If-None-Match": etag})
    assert moved.status_code == 200
    assert moved.json()["version"] > first.json()["version"]
    assert client.get(f"/public/events/{uuid.uuid4()}/version").status_code == 404


def test_published_results_and_indexes_return_identical_bytes_forever(
    sign_in: SignIn,
    client: TestClient,
    make_app: Callable[[], FastAPI],
    clock: FakeClock,
    beacons: FakeBeacons,
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=4, batch_size=2)
    batch = revealed(ada, clock, beacons, event_id)
    index = _public(client, event_id)
    (listed,) = index["batches"]
    assert listed["status"] == "REVEALED"
    version_url = client.get(f"/public/events/{event_id}/version").json()["index"]
    result = client.get(listed["result"])
    assert result.headers["cache-control"] == "public, max-age=31536000, immutable"
    body = result.json()
    assert body["winners"] == [w["id"] for w in batch["winners"]]
    assert body["commitmentHash"] == batch["commitment_hash"]
    assert body["beacon"]["round"] == batch["beacon_round"]
    assert len(body["beacon"]["randomness"]) == 64
    assert "label" not in result.text and "Ana Santos" not in result.text  # IDs only

    # Later changes get new URLs; the old ones keep their bytes, even from a fresh server.
    redraw_url = f"/events/{event_id}/rounds/1/batches/1/redraws"
    ada.post(redraw_url, json={"entry_id": body["winners"][0], "reason": "no-show"})
    revealed(ada, clock, beacons, event_id)
    later = _public(client, event_id)
    assert later["batches"][0]["result"] != listed["result"]
    assert len(later["batches"]) == 2
    with TestClient(make_app()) as fresh:
        assert fresh.get(listed["result"]).content == result.content
        assert fresh.get(version_url).content == client.get(version_url).content
    replaced = client.get(later["batches"][0]["result"]).json()
    assert replaced["replacements"][0]["entryId"] == body["winners"][0]

    missing = client.get(f"/public/events/{event_id}/results/999")
    assert missing.status_code == 404 and missing.headers["cache-control"] == "no-store"
    future = client.get(f"/public/events/{event_id}/versions/999")
    assert future.status_code == 404 and future.headers["cache-control"] == "no-store"


def test_a_live_off_round_shows_nothing_until_it_ends_but_logs_everything(
    sign_in: SignIn,
    client: TestClient,
    clock: FakeClock,
    beacons: FakeBeacons,
    database_url: str,
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=2, batch_size=1, live_view=False)
    first = revealed(ada, clock, beacons, event_id)
    log = asyncio.run(audit_records(database_url, event_id))
    assert [t for t, _ in log].count("draw.reveal") == 1  # logged...
    reveal_seq = len(log)

    held = _public(client, event_id)  # ...but only the commitment is public
    assert [b["status"] for b in held["batches"]] == ["COMMITTED"]
    commitment = client.get(held["batches"][0]["result"]).json()
    assert (commitment["winners"], commitment["beacon"]) == ([], None)
    assert commitment["commitmentHash"] == first["commitment_hash"]
    hidden = client.get(f"/public/events/{event_id}/results/{reveal_seq}")
    assert hidden.status_code == 404 and hidden.headers["cache-control"] == "no-store"

    # The next batch's commitment is public at once and shows nothing of batch 1's result.
    second = draw(ada, event_id)
    held_index_url = client.get(f"/public/events/{event_id}/version").json()["index"]
    held_index = client.get(held_index_url)
    listed = held_index.json()["batches"]
    assert [b["status"] for b in listed] == ["COMMITTED", "COMMITTED"]
    next_commitment = client.get(listed[1]["result"])
    assert next_commitment.json()["winners"] == []
    assert "replacements" in next_commitment.json() and first["winners"][0]["id"] not in (
        next_commitment.text
    )

    clock.now = at(second["beacon_round"])  # the round's last winner: it ends
    beacons.publish(second["beacon_round"], bytes(32))
    assert resolve(ada) == 1
    ended = _public(client, event_id)
    assert [b["status"] for b in ended["batches"]] == ["REVEALED", "REVEALED"]
    shown = client.get(f"/public/events/{event_id}/results/{reveal_seq}").json()
    assert shown["winners"] == [w["id"] for w in first["winners"]]
    assert client.get(held_index_url).content == held_index.content  # old versions don't change


def _read_as(version: int) -> Callable[[], Awaitable[int]]:
    async def read() -> int:
        return version

    return read


def test_the_version_is_held_in_memory_between_reads() -> None:
    async def run() -> None:
        cache = VersionCache(ttl=60)
        event_id = uuid.uuid4()
        assert cache.get(event_id) is None
        assert await cache.get_or_read(event_id, _read_as(7)) == 7
        assert await cache.get_or_read(event_id, _read_as(8)) == 7
        cache.forget(event_id)
        assert await cache.get_or_read(event_id, _read_as(8)) == 8
        off = VersionCache(ttl=0)
        assert await off.get_or_read(event_id, _read_as(7)) == 7
        assert off.get(event_id) is None

    asyncio.run(run())


def test_a_read_in_flight_when_the_version_is_forgotten_is_not_held() -> None:
    async def run() -> None:
        cache = VersionCache(ttl=60)
        event_id = uuid.uuid4()
        release = asyncio.Event()

        async def slow_old_read() -> int:
            await release.wait()
            return 1

        old_read = asyncio.create_task(cache.get_or_read(event_id, slow_old_read))
        await asyncio.sleep(0)
        cache.forget(event_id)  # a change commits while the old read is still running
        assert await cache.get_or_read(event_id, _read_as(2)) == 2  # doesn't join the old read
        release.set()
        assert await old_read == 1
        assert cache.get(event_id) == 2

    asyncio.run(run())


def test_the_version_moves_at_once_after_each_change_despite_the_cache(
    held_sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = held_sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=2, batch_size=2, alternates=1)
    url = f"/public/events/{event_id}/version"
    versions = [ada.get(url).json()["version"]]

    def moved() -> None:
        version = ada.get(url).json()["version"]
        assert version > versions[-1]
        versions.append(version)

    batch = draw(ada, event_id)  # the lock-in
    moved()
    clock.now = at(batch["beacon_round"])
    beacons.publish(batch["beacon_round"], bytes(32))
    assert resolve(ada) == 1  # the reveal, committed by the resolver in the background
    moved()
    winner = ada.get(f"/events/{event_id}/rounds/1").json()["batches"][0]["winners"][0]["id"]
    batches = f"/events/{event_id}/rounds/1/batches/1"
    redraw = {"entry_id": winner, "reason": "no-show"}
    assert ada.post(f"{batches}/redraws", json=redraw).status_code == 200
    moved()
    assert ada.post(f"{batches}/void", json={"reason": "wrong list"}).status_code == 200
    moved()


def test_idle_polling_reads_the_version_once_per_ttl(held_sign_in: SignIn) -> None:
    ada = held_sign_in("ada@example.com")
    event_id = frozen_event(ada)
    engine = ada.app.state.engine.sync_engine  # type: ignore[attr-defined]
    statements: list[str] = []

    def count(*args: Any) -> None:
        statements.append(args[2])

    event.listen(engine, "before_cursor_execute", count)
    try:
        first = ada.get(f"/public/events/{event_id}/version").json()
        queried = len(statements)
        polls = [ada.get(f"/public/events/{event_id}/version").json() for _ in range(9)]
    finally:
        event.remove(engine, "before_cursor_execute", count)
    assert queried > 0
    assert len(statements) == queried  # the nine polls after the first reach no database
    assert polls == [first] * 9


def test_only_a_committed_append_clears(
    sign_in: SignIn, clock: FakeClock, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    first, second = (uuid.UUID(ada.post("/events", json={"name": n}).json()["id"]) for n in "FG")
    seen: list[uuid.UUID] = []

    async def run() -> None:
        engine = create_engine(database_url)
        async with create_sessionmaker(engine, after_logged=seen.append)() as session:
            await AuditRepository(session, first).append("event.renamed", {"name": "H"}, clock())
            await session.rollback()
            assert seen == []
            audit = AuditRepository(session, second)
            await audit.append("event.renamed", {"name": "I"}, clock())
            async with session.begin_nested():  # a savepoint released isn't a commit
                await audit.append("event.renamed", {"name": "J"}, clock())
            assert seen == []
            await session.commit()
        await engine.dispose()

    asyncio.run(run())
    # The rolled-back event is never forgotten, even by the session's next commit, and the
    # committed one once, however many records its transaction appended.
    assert seen == [second]


def test_the_event_details_are_public_and_briefly_cached(
    sign_in: SignIn, client: TestClient
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Spring fair"}).json()["id"]
    details = {"date": "2027-04-14", "time_zone": "Europe/London", "organiser": "PTA"}
    assert ada.patch(f"/events/{event_id}", json=details).status_code == 200

    before = client.get(f"/public/events/{event_id}")  # no account needed
    assert before.status_code == 200
    assert before.headers["cache-control"] == "public, max-age=60"
    assert before.json() == {
        "event": event_id,
        "name": "Spring fair",
        "date": "2027-04-14",
        "timeZone": "Europe/London",
        "organiser": "PTA",
        "entries": None,
        "privateDeleted": None,
        "closed": False,
        "released": False,
        "logo": None,
        "badge": True,
    }
    assert client.get(f"/public/events/{event_id}/entries").status_code == 404  # not frozen yet

    response = ada.post(
        f"/events/{event_id}/entries/import",
        files={"file": ("list.csv", b"name\nAda\nGrace\nLinus\n")},
        data={"label_column": "name"},
    )
    assert response.status_code == 200, response.text
    root = ada.post(f"/events/{event_id}/entries/freeze").json()["pool_root"]
    entries = client.get(f"/public/events/{event_id}").json()["entries"]
    assert entries["count"] == 3
    assert entries["poolRoot"] == root
    assert entries["frozenAt"].endswith("Z")
    assert [e["id"] for e in client.get(f"/public/events/{event_id}/entries").json()] == [
        "GB-0001",
        "GB-0002",
        "GB-0003",
    ]
    assert client.get(f"/public/events/{uuid.uuid4()}").status_code == 404


def test_the_public_index_shows_round_settings_only_not_who_set_them(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id)
    (shown,) = _public(ada, event_id)["rounds"]
    assert set(shown) == {
        "round",
        "prize",
        "winners",
        "batchSize",
        "alternates",
        "priorWinners",
        "liveView",
    }
    # The downloadable bundle keeps the whole record, who configured it included.
    audit = ada.get(f"/public/events/{event_id}/bundle").json()["audit"]
    (configured,) = [r for r in audit if r["type"] == "round.configured"]
    assert configured["payload"]["by"] == ada.get("/me").json()["id"]
