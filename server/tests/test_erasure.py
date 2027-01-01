"""Erasure: an owner deleting a list's private columns early, a person deleting their account, and
the sweep purging sign-in links and sessions that can no longer be used."""

import asyncio
import uuid
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Any

import pytest
from drawing import (
    add_round,
    at,
    audit_records,
    draw,
    frozen_event,
    resolve,
    revealed,
    statuses,
    vector_csv,
)
from fakes import FakeBeacons, FakeClock, Outbox, SignIn
from fastapi import FastAPI
from fastapi.testclient import TestClient
from paid import paid_event
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from glassbowl_draw.raffle import Entry, replay_json
from glassbowl_server.audit.chain import AuditRecord, verify_chain
from glassbowl_server.db import create_engine, create_sessionmaker
from glassbowl_server.models import Account, EventMember, Session, SignInToken
from glassbowl_server.repositories.event_rows import lock_event
from glassbowl_server.services import events as events_service
from glassbowl_server.services.retention import RetentionSweep

pytestmark = pytest.mark.db


def _import(client: TestClient, event_id: str) -> None:
    response = client.post(
        f"/events/{event_id}/entries/import",
        files={"file": ("list.csv", vector_csv())},
        data={"id_column": "id", "label_column": "name"},
    )
    assert response.status_code == 200, response.text


def _labels(client: TestClient, event_id: str) -> list[str]:
    return [e["label"] for e in client.get(f"/events/{event_id}/entries").json()["entries"]]


async def _count(url: str, model: Any) -> int:
    engine = create_engine(url)
    async with create_sessionmaker(engine)() as session:
        count = int(await session.scalar(select(func.count()).select_from(model)) or 0)
    await engine.dispose()
    return count


def _with_operator(client: TestClient, url: str, sign_in: SignIn) -> tuple[str, TestClient]:
    event_id = paid_event(client, url)
    invited = client.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"})
    assert invited.status_code == 201, invited.text
    return event_id, sign_in("cy@example.com")


# Deleting a list's private columns now.


def test_the_owner_deletes_the_private_columns_now_and_the_draws_still_verify(
    sign_in: SignIn, database_url: str, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=2, batch_size=2)
    revealed(ada, clock, beacons, event_id)
    ids = [e["id"] for e in ada.get(f"/events/{event_id}/entries").json()["entries"]]

    response = ada.delete(f"/events/{event_id}/entries/private")
    assert response.status_code == 200, response.text
    assert response.json() == {"entries": len(ids)}
    assert _labels(ada, event_id) == ids  # IDs shown where names were
    assert ada.get(f"/events/{event_id}").json()["private_deleted_at"] is not None
    type_, payload = asyncio.run(audit_records(database_url, event_id))[-1]
    me = ada.get("/me").json()["id"]
    assert (type_, payload) == (
        "entries.private_deleted",
        {"count": len(ids), "by": me, "reason": "owner"},
    )
    assert ada.get(f"/public/events/{event_id}/bundle").status_code == 200

    again = ada.delete(f"/events/{event_id}/entries/private")
    assert again.status_code == 409


def test_the_public_record_shows_when_and_why_the_owner_deleted_the_private_columns(
    sign_in: SignIn, client: TestClient
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    assert ada.delete(f"/events/{event_id}/entries/private").status_code == 200

    about = client.get(f"/public/events/{event_id}").json()
    deleted = about["privateDeleted"]
    assert sorted(deleted) == ["at", "reason"]  # never who deleted
    assert deleted["reason"] == "owner"
    assert deleted["at"].endswith("Z")
    assert about["closed"] is False


def test_a_deletion_before_the_list_was_locked_in_is_not_on_the_record(
    sign_in: SignIn, client: TestClient
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Gala"}).json()["id"]
    _import(ada, event_id)
    assert ada.delete(f"/events/{event_id}/entries/private").status_code == 200

    frozen_event(ada, event_id)  # imported again, with names, and locked in

    about = client.get(f"/public/events/{event_id}").json()
    assert about["entries"] is not None
    assert about["privateDeleted"] is None


def test_there_is_nothing_to_delete_without_a_list(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Gala"}).json()["id"]
    assert ada.delete(f"/events/{event_id}/entries/private").status_code == 409


def test_only_the_owner_can_delete_the_private_columns(sign_in: SignIn, database_url: str) -> None:
    ada = sign_in("ada@example.com")
    event_id, cy = _with_operator(ada, database_url, sign_in)
    _import(ada, event_id)
    assert cy.delete(f"/events/{event_id}/entries/private").status_code == 403
    assert (
        sign_in("bob@example.com").delete(f"/events/{event_id}/entries/private").status_code == 404
    )
    assert ada.get(f"/events/{event_id}").json()["private_deleted_at"] is None


# Deleting an account.


def test_deleting_an_account_needs_its_email_typed_again(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    refused = ada.request("DELETE", "/me", json={"confirm": "someone@example.com"})
    assert refused.status_code == 422
    assert ada.get("/me").status_code == 200


def test_an_owner_deleting_their_account_leaves_each_event_as_a_public_record(
    sign_in: SignIn, database_url: str, outbox: Outbox
) -> None:
    ada = sign_in("ada@example.com")
    event_id, cy = _with_operator(ada, database_url, sign_in)
    frozen_event(ada, event_id)
    ada_id = ada.get("/me").json()["id"]
    cy_id = cy.get("/me").json()["id"]

    deleted = ada.request("DELETE", "/me", json={"confirm": " Ada@Example.com "})
    assert deleted.status_code == 204, deleted.text
    assert "glassbowl_session" in deleted.headers["set-cookie"]  # the cookie is cleared
    assert ada.get("/me").status_code == 401

    # The record stays, for anyone; the operator's access ends with it.
    assert cy.get(f"/public/events/{event_id}").status_code == 200
    assert cy.get(f"/public/events/{event_id}/bundle").status_code == 200
    assert cy.get(f"/events/{event_id}").status_code == 404
    records = asyncio.run(audit_records(database_url, event_id))
    assert records[-3][0] == "entries.private_deleted"
    assert records[-3][1]["reason"] == "account deleted"
    assert records[-2] == (
        "member.removed",
        {"account": cy_id, "role": "operator", "by": ada_id},
    )
    assert records[-1] == ("event.closed", {"by": ada_id, "reason": "account deleted"})
    assert all("ada@example.com" not in str(payload) for _, payload in records)
    assert asyncio.run(_count(database_url, Account)) == 1  # only Cy's

    # The public record says why the names went, and that nobody will draw again.
    about = cy.get(f"/public/events/{event_id}").json()
    assert about["privateDeleted"]["reason"] == "account deleted"
    assert about["closed"] is True
    assert about["released"] is True

    # Signing in again makes a new, empty account.
    assert sign_in("ada@example.com").get("/events").json() == []


def test_an_owner_deleting_their_account_closes_an_event_without_entries(
    sign_in: SignIn, client: TestClient, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Gala"}).json()["id"]
    ada_id = ada.get("/me").json()["id"]

    assert ada.request("DELETE", "/me", json={"confirm": "ada@example.com"}).status_code == 204

    about = client.get(f"/public/events/{event_id}").json()
    assert about["closed"] is True
    assert about["released"] is True
    assert about["privateDeleted"] is None
    records = asyncio.run(audit_records(database_url, event_id))
    assert records[-1] == ("event.closed", {"by": ada_id, "reason": "account deleted"})


def test_an_operator_deleting_their_account_leaves_the_event_alone(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id, cy = _with_operator(ada, database_url, sign_in)
    _import(ada, event_id)
    cy_id = cy.get("/me").json()["id"]
    assert cy.request("DELETE", "/me", json={"confirm": "cy@example.com"}).status_code == 204
    assert [m["role"] for m in ada.get(f"/events/{event_id}/members").json()] == ["owner"]
    assert ada.get(f"/events/{event_id}").json()["private_deleted_at"] is None
    # Their leaving is on the record, which also ends their open streams of it.
    records = asyncio.run(audit_records(database_url, event_id))
    assert records[-1] == ("member.removed", {"account": cy_id, "role": "operator", "by": cy_id})


def test_an_owner_deleting_their_account_deletes_operators_who_never_signed_in(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    invited = ada.post(f"/events/{event_id}/operators", json={"email": "dee@example.com"})
    assert invited.status_code == 201, invited.text

    assert ada.request("DELETE", "/me", json={"confirm": "ada@example.com"}).status_code == 204
    # Dee was only ever invited, to an event nobody runs any more: nothing of theirs is kept.
    assert asyncio.run(_count(database_url, Account)) == 0
    assert asyncio.run(_count(database_url, SignInToken)) == 0


def test_an_invitee_on_another_owners_event_keeps_their_account_and_that_event(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    bob = sign_in("bob@example.com")
    adas = paid_event(ada, database_url)
    bobs = paid_event(bob, database_url, name="Gala")
    for client, event_id in ((ada, adas), (bob, bobs)):
        invited = client.post(f"/events/{event_id}/operators", json={"email": "dee@example.com"})
        assert invited.status_code == 201, invited.text

    assert ada.request("DELETE", "/me", json={"confirm": "ada@example.com"}).status_code == 204
    # Dee is still invited to Bob's event, so their account stays, and so does Bob's.
    assert asyncio.run(_count(database_url, Account)) == 2
    members = bob.get(f"/events/{bobs}/members").json()
    assert sorted(m["role"] for m in members) == ["operator", "owner"]
    dee = sign_in("dee@example.com")
    assert [e["id"] for e in dee.get("/events").json()] == [bobs]


def test_an_operator_removed_while_waiting_for_the_lock_cannot_draw(
    sign_in: SignIn, database_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    ada = sign_in("ada@example.com")
    event_id, cy = _with_operator(ada, database_url, sign_in)
    frozen_event(ada, event_id)
    add_round(ada, event_id)
    cy_id = uuid.UUID(cy.get("/me").json()["id"])

    async def removed_first(session: AsyncSession, locked: Any) -> None:
        # Cy passed the first check; the owner removes them before Cy's request holds the lock.
        engine = create_engine(database_url)
        async with create_sessionmaker(engine)() as other, other.begin():
            await other.execute(delete(EventMember).where(EventMember.account_id == cy_id))
        await engine.dispose()
        await lock_event(session, locked)

    monkeypatch.setattr(events_service, "lock_event", removed_first)
    response = cy.post(f"/events/{event_id}/rounds/1/batches")
    assert response.status_code == 404, response.text
    monkeypatch.undo()
    assert statuses(ada, event_id) == []  # nothing was committed


# Closing an event: what a live-off round held back is published.


def _version(client: TestClient, event_id: str) -> dict[str, Any]:
    version: dict[str, Any] = client.get(f"/public/events/{event_id}/version").json()
    return version


def _held_live_off_batch(
    ada: TestClient, clock: FakeClock, beacons: FakeBeacons, database_url: str
) -> tuple[str, int]:
    """An event with one batch of a two-batch live-off round revealed, so held back; and the
    reveal's seq."""
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=2, batch_size=1, live_view=False)
    revealed(ada, clock, beacons, event_id)
    log = asyncio.run(audit_records(database_url, event_id))
    assert log[-1][0] == "draw.reveal"
    return event_id, len(log)


def _bundle_records(bundle: dict[str, Any]) -> list[AuditRecord]:
    return [
        AuditRecord(
            event_id=uuid.UUID(bundle["event"]),
            seq=r["seq"],
            type=r["type"],
            at=datetime.fromisoformat(r["at"]),
            payload=r["payload"],
            prev_hash=bytes.fromhex(r["prevHash"]),
            hash=bytes.fromhex(r["hash"]),
        )
        for r in bundle["audit"]
    ]


def test_an_owner_deleting_their_account_publishes_what_a_live_off_round_held(
    held_sign_in: SignIn,
    make_app: Callable[[], FastAPI],
    clock: FakeClock,
    beacons: FakeBeacons,
    database_url: str,
) -> None:
    # One client, whose app holds the public version for a minute, acts and reads: only the
    # deletion forgetting what its app held can show the release.
    client = ada = held_sign_in("ada@example.com")
    event_id, reveal_seq = _held_live_off_batch(ada, clock, beacons, database_url)
    held_version = _version(client, event_id)
    held_index = client.get(held_version["index"])
    assert [b["status"] for b in held_index.json()["batches"]] == ["COMMITTED"]
    held_result = f"/public/events/{event_id}/results/{reveal_seq}"
    assert client.get(held_result).status_code == 404
    latest = client.get(f"/public/events/{event_id}/bundle", follow_redirects=False)
    held_bundle_url = latest.headers["location"]
    held_bundle = client.get(held_bundle_url)
    assert held_bundle.json()["upto"] < reveal_seq  # cut before the held reveal

    assert ada.request("DELETE", "/me", json={"confirm": "ada@example.com"}).status_code == 204
    head = len(asyncio.run(audit_records(database_url, event_id)))

    # The deletion forgot the held version and bundle: the version moves to the closure.
    released = _version(client, event_id)
    assert released["version"] == head > held_version["version"]
    index = client.get(released["index"]).json()
    assert [b["status"] for b in index["batches"]] == ["REVEALED"]
    assert index["batches"][0]["result"].endswith(f"/results/{reveal_seq}")
    assert client.get(held_result).status_code == 200

    # The newest bundle runs to the head, and it replays and verifies.
    bundle = client.get(f"/public/events/{event_id}/bundle").json()
    assert bundle["upto"] == head
    types = [r["type"] for r in bundle["audit"]]
    assert "draw.reveal" in types and types[-1] == "event.closed"
    assert [b["status"] for b in bundle["batches"]] == ["REVEALED"]
    entries = [Entry(e["id"], private_hash=e["privateHash"]) for e in bundle["entries"]["list"]]
    replayed = replay_json(bundle["raffleId"], entries, bundle["draws"])
    assert [b.winners for b in replayed] == [b["winners"] for b in bundle["batches"]]
    assert verify_chain(uuid.UUID(event_id), _bundle_records(bundle)).seq == head
    assert client.get(f"/public/events/{event_id}").json()["released"] is True

    # What was served before keeps its bytes, even from a fresh server.
    with TestClient(make_app()) as fresh:
        assert fresh.get(held_version["index"]).content == held_index.content
        assert fresh.get(held_bundle_url).content == held_bundle.content


def test_a_batch_revealed_after_the_event_closes_is_public_at_once(
    sign_in: SignIn, client: TestClient, clock: FakeClock, beacons: FakeBeacons, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=2, batch_size=1, live_view=False)
    batch = draw(ada, event_id)  # locked in, not yet revealed
    assert ada.request("DELETE", "/me", json={"confirm": "ada@example.com"}).status_code == 204

    clock.now = at(batch["beacon_round"])
    beacons.publish(batch["beacon_round"], bytes(32))
    assert resolve(client) == 1
    head = len(asyncio.run(audit_records(database_url, event_id)))
    version = _version(client, event_id)
    assert version["version"] == head  # the reveal, published as it was logged
    index = client.get(version["index"]).json()
    assert [b["status"] for b in index["batches"]] == ["REVEALED"]


def test_an_event_closed_before_closures_were_logged_still_holds_its_results(
    sign_in: SignIn, client: TestClient, clock: FakeClock, beacons: FakeBeacons, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id, reveal_seq = _held_live_off_batch(ada, clock, beacons, database_url)
    held_version = _version(client, event_id)

    # As account deletion did before event.closed: the owner goes, nothing is logged.
    async def remove_owner() -> None:
        engine = create_engine(database_url)
        async with create_sessionmaker(engine)() as session, session.begin():
            await session.execute(
                delete(EventMember).where(EventMember.event_id == uuid.UUID(event_id))
            )
        await engine.dispose()

    asyncio.run(remove_owner())
    about = client.get(f"/public/events/{event_id}").json()
    assert (about["closed"], about["released"]) == (True, False)
    assert _version(client, event_id) == held_version
    assert client.get(f"/public/events/{event_id}/results/{reveal_seq}").status_code == 404
    bundle = client.get(f"/public/events/{event_id}/bundle").json()
    assert bundle["upto"] < reveal_seq


# Purging sign-in links and sessions.


def test_the_sweep_purges_used_and_expired_links_and_expired_sessions(
    sign_in: SignIn, database_url: str, clock: FakeClock
) -> None:
    ada = sign_in("ada@example.com")  # one link, used; one session
    assert ada.post("/auth/sign-in", json={"email": "bob@example.com"}).status_code == 202
    assert ada.portal is not None
    sweep = RetentionSweep(ada.app.state.sessionmaker, clock, timedelta(hours=1))  # type: ignore[attr-defined]

    assert ada.portal.call(sweep.purge_sign_ins, clock.now) == (1, 0)  # Bob's is still usable
    assert asyncio.run(_count(database_url, SignInToken)) == 1

    clock.advance(timedelta(days=31))  # past the link's 15 minutes and the session's 30 days
    assert ada.portal.call(sweep.purge_sign_ins, clock.now) == (1, 1)
    assert asyncio.run(_count(database_url, SignInToken)) == 0
    assert asyncio.run(_count(database_url, Session)) == 0


def test_a_sweep_purges_the_links_and_sessions_too(
    sign_in: SignIn, database_url: str, clock: FakeClock
) -> None:
    ada = sign_in("ada@example.com")
    assert ada.portal is not None
    sweep = RetentionSweep(ada.app.state.sessionmaker, clock, timedelta(hours=1))  # type: ignore[attr-defined]

    clock.advance(timedelta(days=31))
    ada.portal.call(sweep.sweep)
    assert asyncio.run(_count(database_url, SignInToken)) == 0
    assert asyncio.run(_count(database_url, Session)) == 0
