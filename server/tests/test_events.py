"""Tenant isolation and roles, through the API and directly against the repository."""

import asyncio
import datetime as dt
import uuid
from datetime import timedelta

import pytest
from drawing import audit_records
from fakes import FakeClock, Outbox, SignIn
from fastapi import FastAPI
from fastapi.testclient import TestClient
from paid import change_plan, paid_event
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from glassbowl_server.api.deps import EventServiceDep
from glassbowl_server.db import create_engine, create_sessionmaker
from glassbowl_server.errors import ConflictError
from glassbowl_server.models import Account, Event, Role
from glassbowl_server.repositories.accounts import AccountRepository
from glassbowl_server.repositories.events import EventRepository
from glassbowl_server.services.events import EventService
from glassbowl_server.services.permissions import Action

pytestmark = pytest.mark.db


def _create_event(client: TestClient, name: str = "Spring fair") -> str:
    response = client.post("/events", json={"name": name})
    assert response.status_code == 201
    event_id: str = response.json()["id"]
    return event_id


def test_the_creator_owns_the_event(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = _create_event(ada)
    assert ada.get(f"/events/{event_id}").json() == {
        "id": event_id,
        "name": "Spring fair",
        "role": "owner",
        "date": None,
        "time_zone": None,
        "organiser": None,
        "frozen_at": None,
        "pool_root": None,
        "plan": "FREE",
        "limits": {
            "entries": 1_000,
            "rounds": 3,
            "operators": False,
            "max_operators": 0,
            "logo": False,
        },
        "retention_days": 30,
        "private_deleted_at": None,
        "logo": None,
        "private_deletion_due": None,
        "entry_count": 0,
        "round_count": 0,
        "finished": False,
        "live_events": {"cap": 2, "others": [], "would_be_live_until": "2027-04-03T00:00:00Z"},
        "pass_checkout": None,
    }
    assert [m["role"] for m in ada.get(f"/events/{event_id}/members").json()] == ["owner"]


def test_the_events_list_counts_each_events_entries_and_rounds(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = _create_event(ada)
    pasted = ada.post(f"/events/{event_id}/entries/paste", json={"text": "Ana\nBen\nCy"})
    assert pasted.status_code == 200
    prize = {"prize": "Hamper", "winners": 1, "batch_size": 1, "alternates": None}
    assert ada.post(f"/events/{event_id}/rounds", json=prize).status_code == 201
    [event] = ada.get("/events").json()
    assert (event["entry_count"], event["round_count"]) == (3, 1)


def test_each_account_lists_only_its_own_events(sign_in: SignIn) -> None:
    ada, bob = sign_in("ada@example.com"), sign_in("bob@example.com")
    _create_event(ada, "Ada's fair")
    _create_event(bob, "Bob's gala")
    assert [e["name"] for e in ada.get("/events").json()] == ["Ada's fair"]
    assert [e["name"] for e in bob.get("/events").json()] == ["Bob's gala"]


def test_cross_tenant_reads_are_refused_as_not_found(sign_in: SignIn) -> None:
    ada, bob = sign_in("ada@example.com"), sign_in("bob@example.com")
    event_id = _create_event(ada)
    for response in (bob.get(f"/events/{event_id}"), bob.get(f"/events/{event_id}/members")):
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "not_found"


def test_cross_tenant_writes_are_refused_and_change_nothing(sign_in: SignIn) -> None:
    ada, bob = sign_in("ada@example.com"), sign_in("bob@example.com")
    event_id = _create_event(ada)
    rename = bob.patch(f"/events/{event_id}", json={"name": "Bob's now"})
    invite = bob.post(f"/events/{event_id}/operators", json={"email": "bob@example.com"})
    assert (rename.status_code, invite.status_code) == (404, 404)
    assert ada.get(f"/events/{event_id}").json()["name"] == "Spring fair"
    assert len(ada.get(f"/events/{event_id}/members").json()) == 1
    assert bob.get("/events").json() == []


def test_an_unknown_event_is_not_found(sign_in: SignIn) -> None:
    assert sign_in("ada@example.com").get(f"/events/{uuid.uuid4()}").status_code == 404


def test_the_owner_renames_the_event(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = _create_event(ada)
    response = ada.patch(f"/events/{event_id}", json={"name": "  Summer fair "})
    assert response.json()["name"] == "Summer fair"


def test_an_event_has_a_date_time_zone_and_public_organiser(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    body = {
        "name": "Office party",
        "date": "2027-04-18",
        "time_zone": "Asia/Manila",
        "organiser": " Finance & Admin team ",
    }
    created = ada.post("/events", json=body).json()
    assert (created["date"], created["time_zone"], created["organiser"]) == (
        "2027-04-18",
        "Asia/Manila",
        "Finance & Admin team",
    )


def test_an_event_cant_be_dated_before_today_in_its_time_zone(
    sign_in: SignIn, clock: FakeClock
) -> None:
    ada = sign_in("ada@example.com")
    clock.advance(timedelta(hours=11))  # 1 April, 20:00 UTC: already 2 April in Manila
    past = ada.post("/events", json={"name": "Fair", "date": "2027-03-31"})
    assert past.status_code == 422
    error = past.json()["error"]
    assert error["code"] == "event_date_past"
    assert error["message"] == "The date can't be in the past. Pick today or a later date."
    assert error["details"]["fields"]["date"] == error["message"]
    in_manila = {"name": "Fair", "date": "2027-04-01", "time_zone": "Asia/Manila"}
    assert ada.post("/events", json=in_manila).status_code == 422
    for zone in (None, "America/Los_Angeles"):  # still 1 April there
        today = {"name": "Fair", "date": "2027-04-01", "time_zone": zone}
        assert ada.post("/events", json=today).status_code == 201


def test_a_new_date_cant_be_in_the_past(sign_in: SignIn, clock: FakeClock) -> None:
    ada = sign_in("ada@example.com")
    event_id = _create_event(ada)
    refused = ada.patch(f"/events/{event_id}", json={"date": "2027-03-31"})
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "event_date_past"
    assert ada.get(f"/events/{event_id}").json()["date"] is None  # unchanged
    clock.advance(timedelta(hours=11))  # 1 April, 20:00 UTC: already 2 April in Manila
    assert ada.patch(f"/events/{event_id}", json={"date": "2027-04-01"}).status_code == 200
    # A new date counts in the time zone sent with it, or else the event's own.
    ada.patch(f"/events/{event_id}", json={"date": None})
    in_manila = {"date": "2027-04-01", "time_zone": "Asia/Manila"}
    assert ada.patch(f"/events/{event_id}", json=in_manila).status_code == 422
    assert ada.patch(f"/events/{event_id}", json={"time_zone": "Asia/Manila"}).status_code == 200
    assert ada.patch(f"/events/{event_id}", json={"date": "2027-04-01"}).status_code == 422
    assert ada.patch(f"/events/{event_id}", json={"date": "2027-04-02"}).status_code == 200


def test_an_event_whose_date_has_passed_can_still_change_its_other_details(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = _create_event(ada)

    async def date_it_last_year() -> None:
        engine = create_engine(database_url)
        async with create_sessionmaker(engine)() as session:
            stored = update(Event).where(Event.id == uuid.UUID(event_id))
            await session.execute(stored.values(date=dt.date(2026, 12, 19)))
            await session.commit()
        await engine.dispose()

    asyncio.run(date_it_last_year())
    changes = {"name": "Winter fair", "organiser": "PTA", "time_zone": "Asia/Manila"}
    assert ada.patch(f"/events/{event_id}", json=changes).status_code == 200
    same_date = ada.patch(f"/events/{event_id}", json={"date": "2026-12-19", "retention_days": 7})
    assert same_date.status_code == 200, same_date.text
    assert ada.patch(f"/events/{event_id}", json={"date": "2026-12-20"}).status_code == 422


def test_an_unknown_time_zone_is_refused(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    response = ada.post("/events", json={"name": "Fair", "time_zone": "Mars/Olympus"})
    assert response.status_code == 422
    event_id = _create_event(ada)
    assert ada.patch(f"/events/{event_id}", json={"time_zone": "UTC+8"}).status_code == 422


def test_patching_changes_only_what_is_sent(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    created = ada.post(
        "/events", json={"name": "Fair", "date": "2027-04-17", "organiser": "PTA"}
    ).json()
    event_id = created["id"]
    patched = ada.patch(f"/events/{event_id}", json={"time_zone": "Europe/Berlin"}).json()
    assert (patched["name"], patched["date"], patched["organiser"], patched["time_zone"]) == (
        "Fair",
        "2027-04-17",
        "PTA",
        "Europe/Berlin",
    )
    cleared = ada.patch(f"/events/{event_id}", json={"organiser": None}).json()
    assert cleared["organiser"] is None and cleared["date"] == "2027-04-17"
    assert ada.patch(f"/events/{event_id}", json={"name": None}).status_code == 422


def test_event_details_go_into_the_audit_log(sign_in: SignIn, database_url: str) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Fair", "organiser": "PTA"}).json()["id"]
    ada.patch(f"/events/{event_id}", json={"name": "Spring fair", "date": "2027-04-17"})
    ada.patch(f"/events/{event_id}", json={"organiser": None})
    records = asyncio.run(audit_records(database_url, event_id))
    assert [(t, {k: v for k, v in p.items() if k != "owner"}) for t, p in records] == [
        ("event.created", {"name": "Fair", "organiser": "PTA"}),
        ("event.renamed", {"name": "Spring fair"}),
        ("event.details", {"date": "2027-04-17"}),
        ("event.details", {"organiser": ""}),
    ]


def test_an_invited_operator_sees_the_event_with_the_operator_role(
    sign_in: SignIn, outbox: Outbox, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    response = ada.post(f"/events/{event_id}/operators", json={"email": "Cy@Example.com"})
    assert response.status_code == 201
    assert response.json()["role"] == "operator"
    assert "Spring fair" in outbox.last_to("cy@example.com").body

    cy = sign_in("cy@example.com")
    assert cy.get(f"/events/{event_id}").json()["role"] == "operator"
    assert {m["email"] for m in cy.get(f"/events/{event_id}/members").json()} == {
        "ada@example.com",
        "cy@example.com",
    }


def test_an_invited_operator_shows_as_not_signed_in_until_they_do(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    invited = ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"}).json()
    assert (invited["signed_in"], invited["invite_email_failed"]) == (False, False)
    sign_in("cy@example.com")
    members = {m["email"]: m["signed_in"] for m in ada.get(f"/events/{event_id}/members").json()}
    assert members == {"ada@example.com": True, "cy@example.com": True}


def test_an_event_pass_allows_three_operators_invited_ones_included(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    for name in ("cy", "dee", "eve"):
        invite = ada.post(f"/events/{event_id}/operators", json={"email": f"{name}@example.com"})
        assert invite.status_code == 201
    fourth = ada.post(f"/events/{event_id}/operators", json={"email": "fay@example.com"})
    assert fourth.status_code == 402
    assert fourth.json()["error"]["details"] == {
        "limit": "operators",
        "plan": "PASS",
        "lift": None,
        "allowed": 3,
        "requested": 4,
    }


def test_the_owner_only_actions_refuse_an_operator(sign_in: SignIn, database_url: str) -> None:
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    ada.post(f"/events/{event_id}/entries/paste", json={"text": "Ada"})
    ada_id = ada.get("/me").json()["id"]
    ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"})
    cy = sign_in("cy@example.com")
    url = f"/events/{event_id}"
    for response in (
        cy.patch(url, json={"name": "Cy's fair"}),
        cy.patch(url, json={"date": "2027-05-01", "time_zone": "Europe/London"}),
        cy.patch(url, json={"retention_days": 7}),
        cy.post(f"{url}/operators", json={"email": "dee@example.com"}),
        cy.delete(f"{url}/operators/{ada_id}"),
        cy.post(f"{url}/checkout", json={"step": "check"}),
        cy.put(f"{url}/logo", files={"file": ("logo.png", b"not checked")}),
        cy.delete(f"{url}/logo"),
        cy.delete(f"{url}/entries/private"),
    ):
        assert response.status_code == 403, response.request.url
        assert response.json()["error"]["code"] == "forbidden"


def _with_operator(sign_in: SignIn, database_url: str) -> tuple[TestClient, str, str]:
    """Ada's paid event with Cy as its operator: Ada's client, the event and Cy's account ID."""
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    cy: str = ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"}).json()[
        "account_id"
    ]
    return ada, event_id, cy


def test_the_owner_removes_an_operator_who_loses_access_at_once(
    sign_in: SignIn, database_url: str
) -> None:
    ada, event_id, cy_id = _with_operator(sign_in, database_url)
    cy = sign_in("cy@example.com")
    assert cy.get(f"/events/{event_id}").status_code == 200

    response = ada.delete(f"/events/{event_id}/operators/{cy_id}")

    assert response.status_code == 204
    assert cy.get(f"/events/{event_id}").status_code == 404
    assert [m["role"] for m in ada.get(f"/events/{event_id}/members").json()] == ["owner"]
    ada_id = ada.get("/me").json()["id"]
    last = asyncio.run(audit_records(database_url, event_id))[-1]
    assert last == ("member.removed", {"account": cy_id, "role": "operator", "by": ada_id})


def test_only_the_owner_can_remove_an_operator(sign_in: SignIn, database_url: str) -> None:
    ada, event_id, cy_id = _with_operator(sign_in, database_url)
    ada.post(f"/events/{event_id}/operators", json={"email": "dee@example.com"})
    cy, bob = sign_in("cy@example.com"), sign_in("bob@example.com")
    dee_id = next(
        m["account_id"]
        for m in ada.get(f"/events/{event_id}/members").json()
        if m["email"] == "dee@example.com"
    )
    assert cy.delete(f"/events/{event_id}/operators/{dee_id}").status_code == 403
    assert bob.delete(f"/events/{event_id}/operators/{cy_id}").status_code == 404
    assert len(ada.get(f"/events/{event_id}/members").json()) == 3


def test_only_an_operator_of_the_event_can_be_removed(sign_in: SignIn, database_url: str) -> None:
    ada, event_id, cy_id = _with_operator(sign_in, database_url)
    ada_id = ada.get("/me").json()["id"]
    assert ada.delete(f"/events/{event_id}/operators/{cy_id}").status_code == 204
    for account in (cy_id, ada_id, str(uuid.uuid4())):  # removed already, the owner, nobody
        response = ada.delete(f"/events/{event_id}/operators/{account}")
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "not_found"
    assert [m["role"] for m in ada.get(f"/events/{event_id}/members").json()] == ["owner"]


def test_inviting_someone_already_on_the_event_conflicts(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = paid_event(ada, database_url)
    assert ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"}).is_success
    for email in ("cy@example.com", "ada@example.com"):
        response = ada.post(f"/events/{event_id}/operators", json={"email": email})
        assert response.status_code == 409


def test_concurrent_invites_for_the_same_email_add_one_member(database_url: str) -> None:
    asyncio.run(_invite_twice_at_once(database_url))


async def _invite_twice_at_once(url: str) -> None:
    engine = create_engine(url)
    make_session = create_sessionmaker(engine)
    async with make_session() as session:
        owner = await _account(session, "ada@example.com")
        event_id = (await EventRepository(session, owner.id).create("Spring fair")).event.id
        await session.commit()
        await change_plan(session, event_id)

    async def invite() -> int:
        async with make_session() as session:
            service = EventService(session, owner, Outbox(), "http://app", FakeClock())
            try:
                await service.invite_operator(event_id, "cy@example.com")
            except ConflictError:
                return 409
            return 201

    statuses = await asyncio.gather(*(invite() for _ in range(5)))
    async with make_session() as session:
        members = await EventRepository(session, owner.id).members(event_id)
    await engine.dispose()
    assert sorted(statuses) == [201, 409, 409, 409, 409]
    assert [m.email for m in members] == ["ada@example.com", "cy@example.com"]


def _with_probe(app: FastAPI) -> FastAPI:
    """A route that asks the event service for permission to delete the private columns, an
    owner-only action."""

    @app.post("/events/{event_id}/owner-probe")
    async def owner_probe(event_id: uuid.UUID, events: EventServiceDep) -> None:
        await events.authorize(event_id, Action.DELETE_PRIVATE)

    return app


def test_an_operator_attempting_an_owner_only_action_gets_403(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    _with_probe(ada.app)  # type: ignore[arg-type]
    event_id = paid_event(ada, database_url)
    ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"})
    cy = sign_in("cy@example.com")
    _with_probe(cy.app)  # type: ignore[arg-type]

    assert ada.post(f"/events/{event_id}/owner-probe").status_code == 200
    response = cy.post(f"/events/{event_id}/owner-probe")
    assert response.status_code == 403
    assert response.json()["error"] == {
        "code": "forbidden",
        "message": "an event operator can't delete the list's private columns",
    }


async def _repository_probe(url: str, owner_email: str, outsider_email: str) -> None:
    engine = create_engine(url)
    async with create_sessionmaker(engine)() as session:
        owner, outsider = (
            await _account(session, owner_email),
            await _account(session, outsider_email),
        )
        mine = EventRepository(session, owner.id)
        theirs = EventRepository(session, outsider.id)
        event_id = (await mine.create("Spring fair")).event.id

        assert await theirs.get(event_id) is None
        assert await theirs.visible() == []
        assert await theirs.members(event_id) == []
        assert await theirs.update(event_id, {"name": "taken over"}) is False
        assert await theirs.add_member(event_id, outsider.id, Role.OWNER) is False
        view = await mine.get(event_id)
        assert view is not None and view.event.name == "Spring fair"
        assert [m.email for m in await mine.members(event_id)] == [owner_email]
    await engine.dispose()


async def _account(session: AsyncSession, email: str) -> Account:
    return await AccountRepository(session).get_or_create(email)


def test_the_event_repository_is_scoped_to_its_account(database_url: str) -> None:
    asyncio.run(_repository_probe(database_url, "ada@example.com", "bob@example.com"))
