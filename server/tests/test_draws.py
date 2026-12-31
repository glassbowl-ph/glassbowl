"""Rounds, batch draws and the resolver, end to end against Postgres with a fake drand."""

import asyncio
import csv
import io
import time
import uuid
from collections.abc import Callable
from datetime import timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from drawing import (
    CASE,
    VECTORS,
    add_round,
    at,
    audit_records,
    draw,
    frozen_event,
    imported_event,
    resolve,
    revealed,
    statuses,
    wait_for,
)
from fakes import FakeBeacons, FakeClock, SignIn
from fastapi import FastAPI
from fastapi.testclient import TestClient
from paid import paid_event
from sqlalchemy import text

from glassbowl_draw.drand import round_at
from glassbowl_draw.raffle import Entry, Reveal, replay_json
from glassbowl_server.api.csrf import CLIENT_HEADER
from glassbowl_server.db import create_engine
from glassbowl_server.draws.log import event_json
from glassbowl_server.draws.resolver import Resolver
from glassbowl_server.models import PendingBatch
from glassbowl_server.repositories import events as event_repository
from glassbowl_server.repositories.audit import AuditRepository
from glassbowl_server.repositories.draws import PendingBatchRepository

pytestmark = pytest.mark.db


def test_configure_freeze_commit_resolve_matches_the_vectors(
    sign_in: SignIn,
    clock: FakeClock,
    beacons: FakeBeacons,
    database_url: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The vector case's commits and beacons, driven through the API and the resolver, give the
    vector case's commitments and winners byte for byte."""
    ada = sign_in("ada@example.com")
    # The event's UUID is the raffle ID, so the event takes the vectors' one.
    vector_id = uuid.UUID(VECTORS["raffleId"])
    monkeypatch.setattr(event_repository, "uuid", SimpleNamespace(uuid4=lambda: vector_id))
    event_id = frozen_event(ada)
    monkeypatch.undo()
    assert event_id == str(vector_id)
    add_round(ada, event_id, winners=4, batch_size=2)
    add_round(ada, event_id, winners=3, batch_size=3, prior_winners="EXCLUDE")
    commits = [e for e in CASE["events"] if e["type"] == "commit"]
    reveals = [e for e in CASE["events"] if e["type"] == "reveal"]

    for commit, reveal in zip(commits, reveals, strict=True):
        # Time the draw so the server picks the vector's beacon round, 10 s ahead.
        clock.now = at(commit["beaconRound"]) - timedelta(seconds=10)
        beacons.latest = commit["beaconRound"] - 4
        batch = draw(ada, event_id, commit["round"])
        assert batch["beacon_round"] == commit["beaconRound"]
        assert batch["status"] == "COMMITTED" and batch["winners"] == []
        assert resolve(ada) == 0  # not due yet
        clock.now = at(commit["beaconRound"])
        beacons.publish(commit["beaconRound"], bytes.fromhex(reveal["beaconRandomness"]))
        assert resolve(ada) == 1

    states = [ada.get(f"/events/{event_id}/rounds/{n}").json() for n in (1, 2)]
    served = [b for state in states for b in state["batches"]]
    expected = CASE["batches"]
    assert [b["commitment"] for b in served] == [b["commitment"] for b in expected]
    assert [b["commitment_hash"] for b in served] == [b["commitmentHash"] for b in expected]
    assert [[w["id"] for w in b["winners"]] for b in served] == [b["winners"] for b in expected]
    assert served[0]["commitment"]["poolRoot"] == ada.get(f"/events/{event_id}").json()["pool_root"]
    assert served[0]["winners"][0]["label"] in {e["private"]["name"] for e in VECTORS["entries"]}
    assert states[0]["drawn"] == 4 and states[1]["drawn"] == 3

    # The log alone reproduces them with the reference engine.
    audit = asyncio.run(audit_records(database_url, event_id))
    logged = [p["event"] for t, p in audit if t.startswith("draw.")]
    entries = [Entry(e["id"], e["private"]) for e in VECTORS["entries"]]
    assert [b.to_json() for b in replay_json(event_id, entries, logged)] == expected
    reveal_records = [p for t, p in audit if t == "draw.reveal"]
    assert reveal_records[0]["beacon"]["round"] == commits[0]["beaconRound"]


def test_a_restart_during_a_pending_batch_resolves_it_exactly_once(
    make_app: Callable[[], FastAPI],
    sign_in: SignIn,
    clock: FakeClock,
    beacons: FakeBeacons,
    database_url: str,
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id)
    batch = draw(ada, event_id)
    ada.__exit__(None, None, None)  # the server goes away with the batch pending

    clock.now = at(batch["beacon_round"]) + timedelta(seconds=30)
    beacons.publish(batch["beacon_round"], bytes(range(32)))
    with (
        TestClient(make_app(), headers={CLIENT_HEADER: "t"}) as first,
        TestClient(make_app(), headers={CLIENT_HEADER: "t"}) as second,
    ):
        # Two resolvers (a restarted server and a second instance) race for the same batch.
        resolver_a = first.app.state.resolver  # type: ignore[attr-defined]
        resolver_b = second.app.state.resolver  # type: ignore[attr-defined]

        async def both() -> list[int]:
            return list(await asyncio.gather(resolver_a.resolve_due(), resolver_b.resolve_due()))

        assert sorted(first.portal.call(both)) == [0, 1]  # type: ignore[union-attr]
        assert resolve(first) == 0  # and nothing is left to resolve

    audit = asyncio.run(audit_records(database_url, event_id))
    assert [t for t, _ in audit].count("draw.reveal") == 1


def test_a_crash_between_fetching_and_logging_leaves_the_batch_to_be_resolved_again(
    sign_in: SignIn,
    clock: FakeClock,
    beacons: FakeBeacons,
    database_url: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id)
    batch = draw(ada, event_id)
    clock.now = at(batch["beacon_round"])
    beacons.publish(batch["beacon_round"], bytes(range(32)))

    original = AuditRepository.append
    calls = 0

    async def failing_once(self: AuditRepository, *args: Any) -> Any:
        nonlocal calls
        calls += 1
        if calls == 1:
            raise ConnectionError("the database went away")
        return await original(self, *args)

    monkeypatch.setattr(AuditRepository, "append", failing_once)
    assert resolve(ada) == 0
    assert resolve(ada) == 1
    state = ada.get(f"/events/{event_id}/rounds/1").json()
    assert state["batches"][0]["status"] == "REVEALED"
    types = [t for t, _ in asyncio.run(audit_records(database_url, event_id))]
    assert types.count("draw.reveal") == 1


def test_a_batch_is_voided_when_drand_stays_unavailable_and_can_be_recommitted(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id)
    first = draw(ada, event_id)

    clock.now = at(first["beacon_round"]) + timedelta(seconds=119)
    assert resolve(ada) == 0  # still within the two minutes
    clock.now = at(first["beacon_round"]) + timedelta(minutes=2)
    assert resolve(ada) == 1

    state = ada.get(f"/events/{event_id}/rounds/1").json()
    assert state["batches"][0]["status"] == "VOIDED"
    assert state["batches"][0]["void_reason"] == "BeaconUnavailable"
    second = draw(ada, event_id)  # a new commitment for the same batch
    assert (second["batch"], second["beacon_round"] > first["beacon_round"]) == (1, True)
    assert second["commitment_hash"] != first["commitment_hash"]


def test_batches_follow_the_round_settings_until_the_round_is_complete(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=5, batch_size=2, alternates=1)
    sizes = []
    for _ in range(3):
        batch = draw(ada, event_id)
        sizes.append((batch["batch"], batch["batch_size"], batch["commitment"]["alternates"]))
        clock.now = at(batch["beacon_round"])
        beacons.publish(batch["beacon_round"], bytes([batch["batch"]]) * 32)
        assert resolve(ada) == 1
    assert sizes == [(1, 2, 1), (2, 2, 1), (3, 1, 1)]  # the last batch takes what's left
    response = ada.post(f"/events/{event_id}/rounds/1/batches")
    assert response.status_code == 409 and "winners" in response.json()["error"]["message"]
    winners = [
        w["id"]
        for b in ada.get(f"/events/{event_id}/rounds/1").json()["batches"]
        for w in b["winners"]
    ]
    assert len(winners) == len(set(winners)) == 5


def test_drawing_needs_a_frozen_list_and_one_batch_at_a_time(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Fair"}).json()["id"]
    ada.post(f"/events/{event_id}/entries/paste", json={"text": "Ada\nBob\nCy"})
    add_round(ada, event_id)
    unfrozen = ada.post(f"/events/{event_id}/rounds/1/batches")
    assert unfrozen.status_code == 409 and "freeze" in unfrozen.json()["error"]["message"]

    ada.post(f"/events/{event_id}/entries/freeze")
    draw(ada, event_id)
    pending = ada.post(f"/events/{event_id}/rounds/1/batches")
    assert pending.status_code == 409 and "waiting" in pending.json()["error"]["message"]
    assert ada.post(f"/events/{event_id}/rounds/9/batches").status_code == 404


def test_a_commitment_never_names_a_round_drand_has_published(
    clock: FakeClock, beacons: FakeBeacons, sign_in: SignIn
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id)
    # The server's clock is behind drand's: the round 10 s ahead by its clock is already out.
    beacons.latest = round_at((clock.now + timedelta(seconds=10)).timestamp())
    response = ada.post(f"/events/{event_id}/rounds/1/batches")
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "beacon_round_already_past"

    beacons.latest = None  # drand unreachable: nothing to check against, so no commitment
    response = ada.post(f"/events/{event_id}/rounds/1/batches")
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "beacon_unavailable"
    assert ada.get(f"/events/{event_id}/rounds/1").json()["batches"] == []


def test_a_batch_whose_beacons_are_all_forged_is_voided_with_its_own_reason(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id)
    batch = draw(ada, event_id)
    beacons.forged.add(batch["beacon_round"])
    clock.now = at(batch["beacon_round"])
    assert resolve(ada) == 0  # retried: a relay may still serve the genuine beacon
    clock.now += timedelta(minutes=2)
    assert resolve(ada) == 1
    voided = ada.get(f"/events/{event_id}/rounds/1").json()["batches"][0]
    assert (voided["status"], voided["void_reason"]) == ("VOIDED", "BeaconSignatureInvalid")


def test_rounds_are_drawn_in_order(sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=2, batch_size=1)
    add_round(ada, event_id, winners=1, batch_size=1)
    skipped = ada.post(f"/events/{event_id}/rounds/2/batches")
    assert skipped.status_code == 409 and "finish round 1" in skipped.json()["error"]["message"]
    for _ in range(2):
        batch = draw(ada, event_id)
        clock.now = at(batch["beacon_round"])
        beacons.publish(batch["beacon_round"], bytes([batch["batch"]]) * 32)
        assert resolve(ada) == 1
    assert draw(ada, event_id, 2)["round"] == 2


def test_the_resolver_queries_only_while_batches_are_pending(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Neon's free compute sleeps only after 5 idle minutes, so an idle resolver mustn't poll."""
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=2, batch_size=1)
    first = draw(ada, event_id)  # left by a previous run of the server
    clock.now = at(first["beacon_round"])
    beacons.publish(first["beacon_round"], bytes(32))

    queries = 0
    original_due, original_next = PendingBatchRepository.due, PendingBatchRepository.next_due

    async def due(self: PendingBatchRepository, *args: Any) -> Any:
        nonlocal queries
        queries += 1
        return await original_due(self, *args)

    async def next_due(self: PendingBatchRepository) -> Any:
        nonlocal queries
        queries += 1
        return await original_next(self)

    monkeypatch.setattr(PendingBatchRepository, "due", due)
    monkeypatch.setattr(PendingBatchRepository, "next_due", next_due)
    resolver: Resolver = ada.app.state.resolver  # type: ignore[attr-defined]
    draws = resolver.settings.draws.model_copy(
        update={"resolver_interval": timedelta(milliseconds=50)}
    )
    resolver.settings = resolver.settings.model_copy(update={"draws": draws})
    assert ada.portal is not None
    task = ada.portal.start_task_soon(resolver.run)
    try:
        # At startup it resolves what was left pending, then goes quiet.
        wait_for(lambda: statuses(ada, event_id) == ["REVEALED"])
        settled = queries
        time.sleep(0.5)
        assert queries == settled

        second = draw(ada, event_id)  # the commit wakes it
        wait_for(lambda: queries > settled)
        clock.now = at(second["beacon_round"])
        beacons.publish(second["beacon_round"], bytes(32))
        ada.portal.call(resolver.notify)
        wait_for(lambda: statuses(ada, event_id) == ["REVEALED", "REVEALED"])
        settled = queries
        time.sleep(0.5)
        assert queries == settled
    finally:
        task.cancel()


def test_round_settings_are_fixed_once_the_round_starts(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id)
    body = {"prize": "Bike", "winners": 3, "batch_size": 1}
    updated = ada.put(f"/events/{event_id}/rounds/1", json=body).json()
    assert (updated["prize"], updated["alternates"], updated["prior_winners"]) == (
        "Bike",
        1,
        "EXCLUDE",
    )
    draw(ada, event_id)
    assert ada.put(f"/events/{event_id}/rounds/1", json=body).status_code == 409
    bad = ada.post(f"/events/{event_id}/rounds", json={"prize": "x", "winners": 1, "batch_size": 2})
    assert bad.status_code == 422
    # Names the field, so the setup form can mark it.
    assert bad.json()["detail"][0]["loc"] == ["body", "batch_size"]


def _round_too_large(response: Any) -> dict[str, Any]:
    assert response.status_code == 422, response.text
    error: dict[str, Any] = response.json()["error"]
    assert error["code"] == "round_too_large"
    return error


def test_the_freeze_is_refused_while_a_round_asks_for_more_winners_than_its_pool(
    sign_in: SignIn,
) -> None:
    ada = sign_in("ada@example.com")
    event_id = imported_event(ada)
    add_round(ada, event_id, winners=4, batch_size=4)
    add_round(ada, event_id, winners=7, batch_size=7, prior_winners="EXCLUDE")

    error = _round_too_large(ada.post(f"/events/{event_id}/entries/freeze"))

    assert error["details"] == {"round": 2, "winners": 7, "maximum": 6}
    assert error["message"] == (
        "Round 2 · Hamper asks for 7 winners, but only 6 entries are left once earlier rounds'"
        " 4 winners are left out."
    )
    smaller = {"prize": "Hamper", "winners": 6, "batch_size": 6, "prior_winners": "EXCLUDE"}
    assert ada.put(f"/events/{event_id}/rounds/2", json=smaller).status_code == 200
    assert ada.post(f"/events/{event_id}/entries/freeze").status_code == 200


def test_a_round_added_after_the_freeze_must_fit_its_pool(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    url = f"/events/{event_id}/rounds"

    everyone = _round_too_large(
        ada.post(url, json={"prize": "Bike", "winners": 11, "batch_size": 5})
    )
    add_round(ada, event_id, winners=4, batch_size=4)
    rest = _round_too_large(
        ada.post(
            url,
            json={"prize": "Bike", "winners": 7, "batch_size": 7, "prior_winners": "EXCLUDE"},
        )
    )

    message = "Round 1 · Bike asks for 11 winners, but the list has 10 entries."
    assert everyone["details"] == {
        "round": 1,
        "winners": 11,
        "maximum": 10,
        "fields": {"winners": message},
    }
    assert (rest["details"]["round"], rest["details"]["maximum"]) == (2, 6)
    assert [r["number"] for r in ada.get(url).json()] == [1]


def test_a_round_edited_after_the_freeze_may_not_break_a_later_round(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=4, batch_size=4)
    add_round(ada, event_id, winners=4, batch_size=4, prior_winners="EXCLUDE")
    larger = {"prize": "Hamper", "winners": 8, "batch_size": 4}

    error = _round_too_large(ada.put(f"/events/{event_id}/rounds/1", json=larger))

    assert error["details"] == {"round": 2, "winners": 4, "maximum": 2}
    assert [r["winners"] for r in ada.get(f"/events/{event_id}/rounds").json()] == [4, 4]


async def _set_winners(url: str, event_id: str, number: int, winners: int) -> None:
    """Change a round's winners behind the rules' back, as an event frozen before the freeze
    checked rounds could have them."""
    engine = create_engine(url)
    try:
        async with engine.begin() as connection:
            await connection.execute(
                text("UPDATE rounds SET winners = :w WHERE event_id = :event AND number = :n"),
                {"w": winners, "event": event_id, "n": number},
            )
    finally:
        await engine.dispose()


def test_a_round_too_large_from_before_the_rule_is_refused_at_its_first_batch_until_edited(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=4, batch_size=4)
    add_round(ada, event_id, winners=4, batch_size=4, prior_winners="EXCLUDE")
    asyncio.run(_set_winners(database_url, event_id, 2, 7))
    revealed(ada, clock, beacons, event_id)  # round 1 fits, and draws as before

    error = _round_too_large(ada.post(f"/events/{event_id}/rounds/2/batches"))

    assert error["details"] == {"round": 2, "winners": 7, "maximum": 6}
    assert error["message"] == (
        "Round 2 · Hamper asks for 7 winners, but only 6 entries are left once earlier rounds'"
        " 4 winners are left out."
    )
    smaller = {"prize": "Hamper", "winners": 6, "batch_size": 4, "prior_winners": "EXCLUDE"}
    assert ada.put(f"/events/{event_id}/rounds/2", json=smaller).status_code == 200
    assert draw(ada, event_id, 2)["batch"] == 1


def test_a_round_keeps_its_reveal_mode_out_of_the_audit_log(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Fair"}).json()["id"]
    # Rounds can be set up before the list is locked in, as the setup wizard does.
    body = {"prize": "Bike", "winners": 1, "batch_size": 1, "reveal_mode": "one"}
    created = ada.post(f"/events/{event_id}/rounds", json=body)
    assert created.status_code == 201 and created.json()["reveal_mode"] == "one"
    default = ada.post(f"/events/{event_id}/rounds", json={**body, "reveal_mode": None})
    assert default.status_code == 422  # a mode or nothing, not null
    plain = {k: v for k, v in body.items() if k != "reveal_mode"}
    assert ada.post(f"/events/{event_id}/rounds", json=plain).json()["reveal_mode"] == "batch"
    bad = ada.post(f"/events/{event_id}/rounds", json={**body, "reveal_mode": "slow"})
    assert bad.status_code == 422
    payloads = _round_configurations(database_url, event_id)
    assert payloads and all("revealMode" not in p and "reveal_mode" not in p for p in payloads)

    # Changing only the reveal mode changes nothing audited, so it adds no record.
    switched = ada.put(f"/events/{event_id}/rounds/1", json={**body, "reveal_mode": "batch"})
    assert switched.status_code == 200 and switched.json()["reveal_mode"] == "batch"
    assert len(_round_configurations(database_url, event_id)) == len(payloads)
    renamed = ada.put(f"/events/{event_id}/rounds/1", json={**body, "prize": "Car"})
    assert renamed.status_code == 200
    assert len(_round_configurations(database_url, event_id)) == len(payloads) + 1


def _round_configurations(url: str, event_id: str) -> list[dict[str, Any]]:
    return [p for t, p in asyncio.run(audit_records(url, event_id)) if t == "round.configured"]


def test_operators_configure_rounds_and_draw_and_the_log_names_them(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada, paid_event(ada, database_url))
    add_round(ada, event_id)
    ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"})
    cy, bob = sign_in("cy@example.com"), sign_in("bob@example.com")
    body = {"prize": "x", "winners": 1, "batch_size": 1}
    assert cy.post(f"/events/{event_id}/rounds", json=body).status_code == 201
    assert cy.put(f"/events/{event_id}/rounds/1", json={**body, "prize": "y"}).status_code == 200
    assert cy.post(f"/events/{event_id}/rounds/1/batches").status_code == 201
    assert cy.put(f"/events/{event_id}/rounds/1", json=body).status_code == 409  # started
    assert cy.get(f"/events/{event_id}/rounds/1").status_code == 200
    assert bob.post(f"/events/{event_id}/rounds", json=body).status_code == 404
    assert bob.post(f"/events/{event_id}/rounds/1/batches").status_code == 404
    assert bob.get(f"/events/{event_id}/rounds").status_code == 404
    # Each round.configured record names who configured it, by account ID.
    ada_id, cy_id = ada.get("/me").json()["id"], cy.get("/me").json()["id"]
    configured = _round_configurations(database_url, event_id)
    assert [(p["round"], p["by"]) for p in configured] == [(1, ada_id), (2, cy_id), (1, cy_id)]


# --- redraws and voids ----------------------------------------------------------------------


def _ids(people: list[dict[str, Any]]) -> list[str]:
    return [p["id"] for p in people]


def test_a_redraw_takes_the_next_alternate_and_the_redrawn_entry_leaves_the_round(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada, paid_event(ada, database_url))
    add_round(ada, event_id, winners=4, batch_size=2)
    ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"})
    cy = sign_in("cy@example.com")
    first = revealed(ada, clock, beacons, event_id)
    no_show = first["winners"][1]["id"]

    url = f"/events/{event_id}/rounds/1/batches/1/redraws"
    blank = cy.post(url, json={"entry_id": no_show, "reason": "  "})
    assert blank.status_code == 422  # a reason is mandatory
    response = cy.post(url, json={"entry_id": no_show, "reason": "no-show"})
    assert response.status_code == 200, response.text
    batch = response.json()["batches"][0]

    # The replacement is the sequence's next position after the winners, as committed.
    audit = asyncio.run(audit_records(database_url, event_id))
    logged = [p["event"] for t, p in audit if t.startswith("draw.")]
    entries = [Entry(e["id"], e["private"]) for e in VECTORS["entries"]]
    sequence = replay_json(event_id, entries, logged[:2])[0].sequence
    assert batch["winners"][1]["id"] == sequence[2]
    assert _ids(batch["winners"]) == [first["winners"][0]["id"], sequence[2]]
    (replacement,) = batch["replacements"]
    assert (replacement["entry"]["id"], replacement["replaced_by"]["id"]) == (no_show, sequence[2])
    assert replacement["reason"] == "no-show"
    types = [t for t, _ in asyncio.run(audit_records(database_url, event_id))]
    assert types.count("draw.redraw") == 1

    # The no-show stays out of the round: the next batch's pool lacks the three entries used.
    second = draw(ada, event_id)
    assert second["commitment"]["poolSize"] == len(VECTORS["entries"]) - 3


def test_redraws_stop_when_the_alternates_run_out_and_only_a_void_moves_on(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=2, batch_size=2, alternates=1)
    batch = revealed(ada, clock, beacons, event_id)
    url = f"/events/{event_id}/rounds/1/batches/1/redraws"
    first = ada.post(url, json={"entry_id": batch["winners"][0]["id"], "reason": "ineligible"})
    assert first.status_code == 200
    second = ada.post(url, json={"entry_id": batch["winners"][1]["id"], "reason": "no-show"})
    assert second.status_code == 409
    error = second.json()["error"]
    assert error["code"] == "alternates_exhausted"
    assert error["message"] == "this batch has no reserves left; void it to draw again"

    void = ada.post(f"/events/{event_id}/rounds/1/batches/1/void", json={"reason": "no-shows"})
    assert void.status_code == 200
    again = revealed(ada, clock, beacons, event_id)
    assert (again["batch"], again["status"]) == (1, "REVEALED")


def _redraw_first_winner(client: TestClient, event_id: str, batch: dict[str, Any]) -> None:
    url = f"/events/{event_id}/rounds/{batch['round']}/batches/{batch['batch']}/redraws"
    response = client.post(url, json={"entry_id": batch["winners"][0]["id"], "reason": "no-show"})
    assert response.status_code == 200, response.text


def _pool_too_small(response: Any) -> str:
    assert response.status_code == 409, response.text
    error = response.json()["error"]
    assert (error["code"], error["details"]) == ("draw_rule", {"rule": "POOL_TOO_SMALL"})
    assert "POOL_TOO_SMALL" not in error["message"]
    message: str = error["message"]
    return message


def test_a_draw_after_redraws_emptied_the_pool_is_refused_in_words(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=10, batch_size=5, alternates=5)
    _redraw_first_winner(ada, event_id, revealed(ada, clock, beacons, event_id))

    message = _pool_too_small(ada.post(f"/events/{event_id}/rounds/1/batches"))

    assert message == (
        "Round 1 has too few entries left to draw: only 4 can win, and the next batch needs 5."
        " Void batch 1 to put its entries back."
    )


def test_a_round_excluding_earlier_winners_is_refused_in_words_once_redraws_empty_it(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=4, batch_size=4)
    add_round(ada, event_id, winners=6, batch_size=3, prior_winners="EXCLUDE")
    revealed(ada, clock, beacons, event_id)
    _redraw_first_winner(ada, event_id, revealed(ada, clock, beacons, event_id, 2))

    message = _pool_too_small(ada.post(f"/events/{event_id}/rounds/2/batches"))

    assert message == (
        "Round 2 has too few entries left to draw: only 2 can win, and the next batch needs 3."
        " Void batch 1 to put its entries back."
    )
    assert ada.get(f"/events/{event_id}/rounds/2").json()["eligible"] == 2


def test_committing_the_next_batch_closes_redraws_on_the_previous_one(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=4, batch_size=2)
    first = revealed(ada, clock, beacons, event_id)
    pending = draw(ada, event_id)

    url = f"/events/{event_id}/rounds/1/batches/{{}}/redraws"
    closed = ada.post(url.format(1), json={"entry_id": first["winners"][0]["id"], "reason": "x"})
    assert closed.status_code == 409 and closed.json()["error"]["code"] == "round_closed"
    early = ada.post(url.format(2), json={"entry_id": first["winners"][0]["id"], "reason": "x"})
    assert early.status_code == 409 and early.json()["error"]["code"] == "batch_not_revealed"
    assert pending["batch"] == 2

    clock.now = at(pending["beacon_round"])
    beacons.publish(pending["beacon_round"], bytes(32))
    assert resolve(ada) == 1
    second = ada.get(f"/events/{event_id}/rounds/1").json()["batches"][1]
    loser = next(e["id"] for e in VECTORS["entries"] if e["id"] not in _ids(second["winners"]))
    not_a_winner = ada.post(url.format(2), json={"entry_id": loser, "reason": "x"})
    assert not_a_winner.status_code == 422
    assert ada.post(url.format(9), json={"entry_id": loser, "reason": "x"}).status_code == 404


def test_an_operator_voids_and_the_voided_result_stays_in_the_log(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada, paid_event(ada, database_url))
    add_round(ada, event_id, winners=2, batch_size=2)
    ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"})
    cy, bob = sign_in("cy@example.com"), sign_in("bob@example.com")
    batch = revealed(ada, clock, beacons, event_id)

    url = f"/events/{event_id}/rounds/1/batches/1/void"
    assert bob.post(url, json={"reason": "wrong list"}).status_code == 404
    assert cy.post(url, json={"reason": ""}).status_code == 422
    voided = cy.post(url, json={"reason": "wrong list"}).json()["batches"][0]
    assert (voided["status"], voided["void_reason"]) == ("VOIDED", "wrong list")
    assert voided["winners"] == batch["winners"]  # nothing is overwritten
    assert voided["commitment_hash"] == batch["commitment_hash"]
    again = ada.post(url, json={"reason": "again"})
    assert again.status_code == 409 and again.json()["error"]["code"] == "already_voided"

    redo = draw(ada, event_id)  # a new commitment to a later beacon round
    assert redo["batch"] == 1 and redo["beacon_round"] > batch["beacon_round"]
    state = ada.get(f"/events/{event_id}/rounds/1").json()
    assert [b["status"] for b in state["batches"]] == ["VOIDED", "COMMITTED"]
    voids = [p for t, p in asyncio.run(audit_records(database_url, event_id)) if t == "draw.void"]
    assert [v["by"] for v in voids] == [cy.get("/me").json()["id"]]  # who voided, by ID

    # The whole round, too.
    cy_round = cy.post(f"/events/{event_id}/rounds/1/void", json={"reason": "wrong prize"})
    assert cy_round.status_code == 200
    assert [b["status"] for b in cy_round.json()["batches"]] == ["VOIDED", "VOIDED"]


def test_voiding_a_pending_batch_stops_the_resolver_revealing_it(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id)
    batch = draw(ada, event_id)
    void = ada.post(f"/events/{event_id}/rounds/1/batches/1/void", json={"reason": "wrong prize"})
    assert void.status_code == 200
    clock.now = at(batch["beacon_round"])
    beacons.publish(batch["beacon_round"], bytes(32))
    assert resolve(ada) == 0
    assert beacons.fetches == []
    assert statuses(ada, event_id) == ["VOIDED"]
    assert draw(ada, event_id)["batch"] == 1  # and the round can be drawn again


def test_a_round_void_voids_its_batches_newest_first_while_it_is_the_latest_round(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=4, batch_size=2)
    add_round(ada, event_id, winners=1, batch_size=1)
    revealed(ada, clock, beacons, event_id)
    revealed(ada, clock, beacons, event_id)
    earlier = ada.post(f"/events/{event_id}/rounds/1/batches/1/void", json={"reason": "x"})
    assert earlier.status_code == 409 and earlier.json()["error"]["code"] == "round_closed"
    assert ada.post(f"/events/{event_id}/rounds/2/void", json={"reason": "x"}).status_code == 409

    state = ada.post(f"/events/{event_id}/rounds/1/void", json={"reason": "wrong list"}).json()
    assert [b["status"] for b in state["batches"]] == ["VOIDED", "VOIDED"]
    assert state["drawn"] == 0
    log = asyncio.run(audit_records(database_url, event_id))
    voids = [p["event"] for t, p in log if t == "draw.void"]
    assert [v["batch"] for v in voids] == [2, 1]
    redo = draw(ada, event_id)  # round 1 starts again with a new commitment
    assert redo["batch"] == 1

    # Once round 2 has started, round 1 can't be voided.
    clock.now = at(redo["beacon_round"])
    beacons.publish(redo["beacon_round"], bytes(32))
    assert resolve(ada) == 1
    revealed(ada, clock, beacons, event_id)
    revealed(ada, clock, beacons, event_id, 2)
    closed = ada.post(f"/events/{event_id}/rounds/1/void", json={"reason": "x"})
    assert closed.status_code == 409 and closed.json()["error"]["code"] == "round_closed"


def test_a_resolver_holding_a_voided_batch_logs_nothing(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons, database_url: str
) -> None:
    """A resolver that read the pending row before a void (and a recommit) can't reveal it."""
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id)
    draw(ada, event_id)
    resolver: Resolver = ada.app.state.resolver  # type: ignore[attr-defined]

    async def snapshot() -> PendingBatch | None:
        async with resolver.sessionmaker() as session:
            return await PendingBatchRepository(session).for_event(uuid.UUID(event_id))

    assert ada.portal is not None
    stale = ada.portal.call(snapshot)
    assert stale is not None
    ada.post(f"/events/{event_id}/rounds/1/batches/1/void", json={"reason": "wrong prize"})
    draw(ada, event_id)  # the same round and batch, committed to a later beacon round
    reveal = Reveal(1, 1, bytes(32))

    async def finish_stale() -> bool:
        return await resolver._finish(stale, reveal, {"event": event_json(reveal)})

    assert ada.portal.call(finish_stale) is False
    types = [t for t, _ in asyncio.run(audit_records(database_url, event_id))]
    assert types.count("draw.reveal") == 0


def test_a_pending_batch_cannot_be_voided_once_its_beacon_is_out(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id)
    batch = draw(ada, event_id)
    clock.now = at(batch["beacon_round"])  # anyone can now work out the winners
    for url in (f"/events/{event_id}/rounds/1/batches/1/void", f"/events/{event_id}/rounds/1/void"):
        response = ada.post(url, json={"reason": "bad luck"})
        assert response.status_code == 409 and response.json()["error"]["code"] == "beacon_due"
    beacons.publish(batch["beacon_round"], bytes(32))
    assert resolve(ada) == 1  # revealed first; voiding it afterwards is allowed
    url = f"/events/{event_id}/rounds/1/batches/1/void"
    assert ada.post(url, json={"reason": "bad luck"}).status_code == 200


def test_redraw_edge_cases(sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=2, batch_size=2, alternates=3)
    add_round(ada, event_id, winners=1, batch_size=1)
    batch = revealed(ada, clock, beacons, event_id)
    url = f"/events/{event_id}/rounds/1/batches/1/redraws"
    no_show = batch["winners"][0]["id"]

    # A replacement can itself be redrawn; the entry it replaced can't be redrawn again.
    state = ada.post(url, json={"entry_id": no_show, "reason": "no-show"}).json()
    replacement = state["batches"][0]["winners"][0]["id"]
    again = ada.post(url, json={"entry_id": no_show, "reason": "no-show"})
    assert again.status_code == 422
    state = ada.post(url, json={"entry_id": replacement, "reason": "ineligible"}).json()
    assert len(state["batches"][0]["replacements"]) == 2

    # Committing round 2 closes round 1's last batch.
    draw(ada, event_id, 2)
    winner = state["batches"][0]["winners"][1]["id"]
    closed = ada.post(url, json={"entry_id": winner, "reason": "x"})
    assert closed.status_code == 409 and closed.json()["error"]["code"] == "round_closed"


def test_a_voided_batch_cannot_be_redrawn(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id)
    batch = revealed(ada, clock, beacons, event_id)
    ada.post(f"/events/{event_id}/rounds/1/batches/1/void", json={"reason": "wrong list"})
    response = ada.post(
        f"/events/{event_id}/rounds/1/batches/1/redraws",
        json={"entry_id": batch["winners"][0]["id"], "reason": "x"},
    )
    assert response.status_code == 409 and response.json()["error"]["code"] == "batch_not_revealed"


def test_the_pre_draw_check_says_whether_drand_can_be_reached(
    sign_in: SignIn, beacons: FakeBeacons, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada, paid_event(ada, database_url))
    beacons.latest = round_at(time.time())
    check = ada.get(f"/events/{event_id}/draw-check")
    assert check.status_code == 200
    body = check.json()
    assert body["beacon_reachable"] is True and body["latest_round"] == beacons.latest
    assert body["latest_at"] is not None

    beacons.latest = None
    assert ada.get(f"/events/{event_id}/draw-check").json() == {
        "beacon_reachable": False,
        "latest_round": None,
        "latest_at": None,
    }
    stranger = sign_in("bob@example.com")
    assert stranger.get(f"/events/{event_id}/draw-check").status_code == 404
    ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"})
    operator = sign_in("cy@example.com")
    assert operator.get(f"/events/{event_id}/draw-check").status_code == 200  # operators draw


def test_a_draw_naming_a_batch_already_drawn_is_refused(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    """The console and the presenter both press Draw: the second names a batch that's gone, so
    it gets 409 and nothing is drawn twice."""
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=4, batch_size=2)
    revealed(ada, clock, beacons, event_id)
    stale = ada.post(f"/events/{event_id}/rounds/1/batches", json={"batch": 1})
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "batch_already_drawn"
    assert len(ada.get(f"/events/{event_id}/rounds/1").json()["batches"]) == 1
    fresh = ada.post(f"/events/{event_id}/rounds/1/batches", json={"batch": 2})
    assert fresh.status_code == 201
    assert fresh.json()["batch"] == 2


def test_a_round_says_how_many_entries_can_win_its_next_batch(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    total = ada.get(f"/events/{event_id}").json()["entry_count"]
    add_round(ada, event_id, winners=2, batch_size=2)
    add_round(ada, event_id, winners=2, batch_size=2, prior_winners="EXCLUDE")
    add_round(ada, event_id, winners=2, batch_size=2, prior_winners="INCLUDE")
    assert ada.get(f"/events/{event_id}/rounds/1").json()["eligible"] == total
    revealed(ada, clock, beacons, event_id)
    rounds = [ada.get(f"/events/{event_id}/rounds/{n}").json() for n in (1, 2, 3)]
    assert [r["eligible"] for r in rounds] == [total - 2, total - 2, total]


def test_an_event_is_finished_once_every_round_has_its_winners(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=2, batch_size=2)

    def finished() -> tuple[bool, bool]:
        listed = next(e for e in ada.get("/events").json() if e["id"] == event_id)
        return listed["finished"], ada.get(f"/events/{event_id}").json()["finished"]

    assert finished() == (False, False)
    draw(ada, event_id)
    assert finished() == (False, False)  # waiting for its beacon
    revealed_batch = ada.get(f"/events/{event_id}/rounds/1").json()["batches"][-1]
    clock.now = at(revealed_batch["beacon_round"])
    beacons.publish(revealed_batch["beacon_round"], bytes(32))
    assert resolve(ada) == 1
    assert finished() == (True, True)


# --- winners export -------------------------------------------------------------------------


async def _clear_labels(url: str) -> None:
    engine = create_engine(url)
    try:
        async with engine.begin() as connection:
            await connection.execute(text("UPDATE entries SET private = NULL, label = NULL"))
    finally:
        await engine.dispose()


def _rows(response: Any) -> list[list[str]]:
    return list(csv.reader(io.StringIO(response.text)))


def test_a_revealed_batch_downloads_as_csv_with_redraws_in_place_for_owner_and_operator(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada, paid_event(ada, database_url))
    add_round(ada, event_id, winners=4, batch_size=2)
    ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"})
    cy, bob = sign_in("cy@example.com"), sign_in("bob@example.com")
    first = revealed(ada, clock, beacons, event_id)
    url = f"/events/{event_id}/rounds/1/batches/1/winners.csv"

    for who in (ada, cy):
        response = who.get(url)
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/csv")
        disposition = response.headers["content-disposition"]
        assert 'filename="round-1-batch-1-winners.csv"' in disposition
        assert response.headers["cache-control"] == "no-store"  # Cloudflare caches .csv
        before = _rows(response)
    assert before[0] == ["round", "batch", "position", "id", "label"]
    assert [r[:3] for r in before[1:]] == [["1", "1", "1"], ["1", "1", "2"]]
    assert [r[3] for r in before[1:]] == _ids(first["winners"])
    assert [r[4] for r in before[1:]] == [w["label"] for w in first["winners"]]

    redrawn = cy.post(
        f"/events/{event_id}/rounds/1/batches/1/redraws",
        json={"entry_id": first["winners"][0]["id"], "reason": "no-show"},
    ).json()["batches"][0]
    after = _rows(ada.get(url))
    assert [r[3] for r in after[1:]] == _ids(redrawn["winners"])
    assert after[1][3] != first["winners"][0]["id"]  # the replacement took position 1
    assert after[2][3] == first["winners"][1]["id"]

    assert bob.get(url).status_code == 404  # not on the event
    assert ada.get(f"/events/{event_id}/rounds/1/batches/9/winners.csv").status_code == 404
    types = [t for t, _ in asyncio.run(audit_records(database_url, event_id))]
    assert [t for t in types if t.startswith("draw.")] == [
        "draw.commit",
        "draw.reveal",
        "draw.redraw",
    ]


def test_deleted_private_columns_give_blank_labels_in_the_winners_csv(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=2, batch_size=2)
    first = revealed(ada, clock, beacons, event_id)
    asyncio.run(_clear_labels(database_url))
    rows = _rows(ada.get(f"/events/{event_id}/rounds/1/batches/1/winners.csv"))
    assert [r[3] for r in rows[1:]] == _ids(first["winners"])
    assert [r[4] for r in rows[1:]] == ["", ""]


def test_winners_csv_is_409_for_a_batch_not_revealed_or_voided(
    sign_in: SignIn, clock: FakeClock, beacons: FakeBeacons
) -> None:
    ada = sign_in("ada@example.com")
    event_id = frozen_event(ada)
    add_round(ada, event_id, winners=2, batch_size=2)
    url = f"/events/{event_id}/rounds/1/batches/1/winners.csv"
    committed = draw(ada, event_id)
    pending = ada.get(url)
    assert (pending.status_code, pending.json()["error"]["code"]) == (409, "batch_not_revealed")

    clock.now = at(committed["beacon_round"])
    beacons.publish(committed["beacon_round"], bytes([committed["beacon_round"] % 256]) * 32)
    assert resolve(ada) == 1
    ada.post(f"/events/{event_id}/rounds/1/batches/1/void", json={"reason": "test"})
    voided = ada.get(url)
    assert (voided.status_code, voided.json()["error"]["code"]) == (409, "batch_voided")
