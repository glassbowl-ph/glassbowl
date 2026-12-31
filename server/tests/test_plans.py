"""Plans and their limits (issue #34): each limit at its boundary, Free's live events (#86), the
plan bound to the event at the freeze, and verification the same on every plan."""

import asyncio
import uuid
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from typing import cast

import pytest
from drawing import add_round, frozen_event, revealed
from fakes import FakeBeacons, FakeClock, Outbox, SignIn
from fastapi import FastAPI
from fastapi.testclient import TestClient
from paid import event_with, set_plan
from sqlalchemy import CheckConstraint, Table, text, update
from sqlalchemy.exc import DBAPIError

from glassbowl_draw.raffle import Entry, replay_json
from glassbowl_server.audit.chain import AuditRecord, verify_chain
from glassbowl_server.db import create_engine, create_sessionmaker
from glassbowl_server.errors import ConflictError, PlanLimitExceededError, status_code_for
from glassbowl_server.models import Event, Plan
from glassbowl_server.repositories.accounts import AccountRepository
from glassbowl_server.rules import plans
from glassbowl_server.services.entries import EntryService
from glassbowl_server.services.events import EventService
from glassbowl_server.services.permissions import Action

# --- the rules ------------------------------------------------------------------------------


def _event(plan: Plan = Plan.FREE, entry_limit: int | None = None) -> Event:
    return Event(id=uuid.uuid4(), name="Spring fair", plan=plan, entry_limit=entry_limit)


@pytest.mark.parametrize(
    ("plan", "entry_limit", "allowed"),
    [(Plan.FREE, None, 1_000), (Plan.PASS, None, 3_000), (Plan.CUSTOM, 12_345, 12_345)],
)
def test_each_plan_takes_entries_up_to_its_limit_and_not_one_more(
    plan: Plan, entry_limit: int | None, allowed: int
) -> None:
    event = _event(plan, entry_limit)
    plans.check_entries(event, allowed)
    with pytest.raises(PlanLimitExceededError) as raised:
        plans.check_entries(event, allowed + 1)
    assert raised.value.details is not None
    assert raised.value.details["allowed"] == allowed
    assert raised.value.details["requested"] == allowed + 1


def test_the_error_says_what_lifts_the_limit() -> None:
    with pytest.raises(PlanLimitExceededError) as free:
        plans.check_entries(_event(), 1_001)
    assert free.value.message == (
        "The Free plan allows up to 1,000 entries; this list has 1,001. "
        "The Event Pass lifts it to 3,000 entries."
    )
    assert free.value.details == {
        "limit": "entries",
        "plan": "FREE",
        "lift": "event_pass",
        "allowed": 1_000,
        "requested": 1_001,
    }
    assert status_code_for(free.value) == 402
    # Beyond the pass nothing lifts it, and no quote is offered.
    for event, count in ((_event(), 3_001), (_event(Plan.PASS), 3_001)):
        with pytest.raises(PlanLimitExceededError) as beyond:
            plans.check_entries(event, count)
        assert beyond.value.details is not None
        assert beyond.value.details["lift"] is None
        assert beyond.value.message.endswith(
            "The Event Pass, up to 3,000 entries, is the largest plan for now."
        )
        assert "@" not in beyond.value.message


def test_free_events_have_three_rounds_and_paid_ones_any_number() -> None:
    plans.check_rounds(_event(), 3)
    with pytest.raises(PlanLimitExceededError, match="allows up to 3 rounds"):
        plans.check_rounds(_event(), 4)
    plans.check_rounds(_event(Plan.PASS), 50)
    plans.check_rounds(_event(Plan.CUSTOM, 20_000), 50)


def test_operators_and_a_logo_come_with_a_paid_plan() -> None:
    for check in (plans.check_operators, plans.check_logo):
        with pytest.raises(PlanLimitExceededError) as raised:
            check(_event())
        assert raised.value.details is not None
        assert raised.value.details["lift"] == "event_pass"
        check(_event(Plan.PASS))
        check(_event(Plan.CUSTOM, 8_000))


def test_a_custom_plan_needs_its_own_limit_within_the_import_limit() -> None:
    for limit in (None, 0, 20_001):
        with pytest.raises(ValueError, match="custom plan needs an entry limit"):
            plans.limits_of(Plan.CUSTOM, limit)
    assert plans.limits_of(Plan.CUSTOM, 20_000).entries == 20_000


def test_a_live_event_counts_until_the_end_of_its_day_and_at_least_the_day_after() -> None:
    event = _event()
    event.date, event.time_zone = date(2027, 3, 20), "Asia/Manila"
    frozen = datetime(2027, 3, 14, 18, 0, tzinfo=UTC)
    assert plans.live_until(event, frozen) == datetime(2027, 3, 20, 16, 0, tzinfo=UTC)  # Manila
    # A date already past, or none, still counts until the end of the day after the freeze, in
    # the event's time zone: frozen on 15 March in Manila, it's live until 17 March there begins.
    event.date = date(2000, 1, 1)
    assert plans.live_until(event, frozen) == datetime(2027, 3, 16, 16, 0, tzinfo=UTC)
    event.date = None
    assert plans.live_until(event, frozen) == datetime(2027, 3, 16, 16, 0, tzinfo=UTC)
    # Without a time zone, in UTC: frozen on 14 March, live until 16 March begins.
    event.time_zone = None
    assert plans.live_until(event, frozen) == datetime(2027, 3, 16, tzinfo=UTC)


def test_a_live_event_counts_whole_days_across_a_clock_change() -> None:
    event = _event()
    event.time_zone = "America/New_York"  # clocks go forward at 2am on 14 March 2027
    # Frozen on 13 March (EST): live until 15 March begins, in EDT after the 23-hour day.
    assert plans.live_until(event, datetime(2027, 3, 13, 17, 0, tzinfo=UTC)) == datetime(
        2027, 3, 15, 4, 0, tzinfo=UTC
    )
    # Dated and frozen on the day itself, just after midnight EST: until 16 March begins (EDT).
    event.date = date(2027, 3, 14)
    assert plans.live_until(event, datetime(2027, 3, 14, 5, 30, tzinfo=UTC)) == datetime(
        2027, 3, 16, 4, 0, tzinfo=UTC
    )
    # Dated a week on: the end of its day, in EDT.
    event.date = date(2027, 3, 21)
    assert plans.live_until(event, datetime(2027, 3, 14, 5, 30, tzinfo=UTC)) == datetime(
        2027, 3, 22, 4, 0, tzinfo=UTC
    )


def test_free_allows_two_live_events_and_says_when_the_first_slot_frees_up() -> None:
    sooner = plans.LiveEvent("Spring fair", datetime(2027, 4, 2, 23, 0, tzinfo=UTC))
    later = plans.LiveEvent("Autumn fair", datetime(2027, 4, 3, tzinfo=UTC))
    plans.check_free_events(_event(), [later])  # the second
    plans.check_free_events(_event(Plan.PASS), [later, sooner])  # a pass doesn't use a slot
    with pytest.raises(PlanLimitExceededError, match="2 live events") as raised:
        plans.check_free_events(_event(), [sooner, later])  # as the repository lists them
    assert "frees up at 2027-04-02T23:00:00Z" in raised.value.message
    assert raised.value.details == {
        "limit": "free_events",
        "plan": "FREE",
        "lift": "event_pass",
        "allowed": 2,
        "requested": 3,
        "live": [
            {"name": "Spring fair", "live_until": "2027-04-02T23:00:00Z"},
            {"name": "Autumn fair", "live_until": "2027-04-03T00:00:00Z"},
        ],
    }


def test_the_database_holds_custom_limits_to_the_import_limit() -> None:
    table = cast(Table, Event.__table__)
    checks = {c.name: str(c.sqltext) for c in table.constraints if isinstance(c, CheckConstraint)}
    assert f"BETWEEN 1 AND {plans.CUSTOM_MAX_ENTRIES}" in checks["ck_events_entry_limit_for_custom"]


# --- through the API ------------------------------------------------------------------------

db = pytest.mark.db


def _set_date(url: str, event_id: str, day: date) -> None:
    async def change() -> None:
        engine = create_engine(url)
        async with create_sessionmaker(engine)() as session:
            stored = update(Event).where(Event.id == uuid.UUID(event_id))
            await session.execute(stored.values(date=day))
            await session.commit()
        await engine.dispose()

    asyncio.run(change())


def _freeze(client: TestClient, event_id: str) -> int:
    return client.post(f"/events/{event_id}/entries/freeze").status_code


@db
def test_a_free_event_freezes_1000_entries_but_not_1001(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    over = event_with(ada, 1_001)
    response = ada.post(f"/events/{over}/entries/freeze")
    assert response.status_code == 402
    assert response.json()["error"]["code"] == "plan_limit_exceeded"
    assert response.json()["error"]["details"]["lift"] == "event_pass"
    assert ada.get(f"/events/{over}").json()["frozen_at"] is None
    assert _freeze(ada, event_with(ada, 1_000, "Autumn fair")) == 200


@db
def test_an_event_pass_freezes_3000_entries_but_not_3001(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    over = event_with(ada, 3_001)
    set_plan(database_url, over, Plan.PASS)
    response = ada.post(f"/events/{over}/entries/freeze")
    assert response.status_code == 402
    assert response.json()["error"]["details"]["lift"] is None
    at_limit = event_with(ada, 3_000, "Autumn fair")
    set_plan(database_url, at_limit, Plan.PASS)
    assert _freeze(ada, at_limit) == 200


@db
def test_a_custom_plan_freezes_up_to_its_own_limit(sign_in: SignIn, database_url: str) -> None:
    ada = sign_in("ada@example.com")
    over = event_with(ada, 1_501)
    set_plan(database_url, over, Plan.CUSTOM, 1_500)
    assert _freeze(ada, over) == 402
    at_limit = event_with(ada, 1_500, "Autumn fair")
    set_plan(database_url, at_limit, Plan.CUSTOM, 1_500)
    assert _freeze(ada, at_limit) == 200
    assert ada.get(f"/events/{at_limit}").json()["limits"] == {
        "entries": 1_500,
        "rounds": None,
        "operators": True,
        "max_operators": 3,
        "logo": True,
    }


@db
def test_a_free_event_configures_three_rounds_but_not_four(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 10)
    body = {"prize": "Hamper", "winners": 1, "batch_size": 1}
    assert [ada.post(f"/events/{event_id}/rounds", json=body).status_code for _ in range(3)] == [
        201
    ] * 3
    fourth = ada.post(f"/events/{event_id}/rounds", json=body)
    assert fourth.status_code == 402
    assert fourth.json()["error"]["details"]["limit"] == "rounds"
    set_plan(database_url, event_id, Plan.PASS)  # upgrading before the freeze lifts it
    assert ada.post(f"/events/{event_id}/rounds", json=body).status_code == 201


@db
def test_a_free_event_has_no_operators(sign_in: SignIn, database_url: str) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 10)
    invite = ada.post(f"/events/{event_id}/operators", json={"email": "bob@example.com"})
    assert invite.status_code == 402
    assert invite.json()["error"]["details"]["limit"] == "operators"
    set_plan(database_url, event_id, Plan.PASS)
    assert (
        ada.post(f"/events/{event_id}/operators", json={"email": "bob@example.com"}).status_code
        == 201
    )


@db
def test_two_free_events_at_a_time(sign_in: SignIn, clock: FakeClock, database_url: str) -> None:
    ada = sign_in("ada@example.com")
    first = event_with(ada, 10)
    ada.patch(f"/events/{first}", json={"date": "2027-04-01", "time_zone": "Europe/London"})
    assert _freeze(ada, first) == 200  # live until 3 April begins in London
    second = event_with(ada, 10, "Autumn fair")
    assert _freeze(ada, second) == 200  # no time zone: until 3 April begins in UTC
    # Drafts are fine; going live while both are on isn't, and the refusal says until when.
    third = event_with(ada, 10, "Winter fete")
    refused = ada.post(f"/events/{third}/entries/freeze")
    assert refused.status_code == 402
    details = refused.json()["error"]["details"]
    assert (details["limit"], details["allowed"], details["requested"]) == ("free_events", 2, 3)
    assert details["live"] == [
        {"name": "Spring fair", "live_until": "2027-04-02T23:00:00Z"},
        {"name": "Autumn fair", "live_until": "2027-04-03T00:00:00Z"},
    ]
    # Another account's free event doesn't count.
    bob = sign_in("bob@example.com")
    assert _freeze(bob, event_with(bob, 10)) == 200
    # A paid event isn't a free one...
    paid = event_with(ada, 10, "Winter gala")
    set_plan(database_url, paid, Plan.PASS)
    assert _freeze(ada, paid) == 200
    # Its date passing (stored directly: a new date can't be in the past) doesn't end it early...
    _set_date(database_url, first, date(2000, 1, 1))
    assert _freeze(ada, third) == 402
    # ...but once it's over (its day, and the day after it went live), the next can go live.
    clock.advance(timedelta(hours=37, minutes=59))
    assert _freeze(ada, third) == 402
    clock.advance(timedelta(minutes=1))
    assert _freeze(ada, third) == 200


@db
def test_the_owner_sees_what_locking_a_free_event_would_use(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    draft = event_with(ada, 10)
    assert ada.get(f"/events/{draft}").json()["live_events"] == {
        "cap": 2,
        "others": [],
        "would_be_live_until": "2027-04-03T00:00:00Z",
    }
    # Worked out again as the details change: until the end of the event's day, in its zone.
    patched = ada.patch(
        f"/events/{draft}", json={"date": "2027-04-10", "time_zone": "Asia/Manila"}
    ).json()
    assert patched["live_events"]["would_be_live_until"] == "2027-04-10T16:00:00Z"
    autumn = event_with(ada, 10, "Autumn fair")
    assert _freeze(ada, autumn) == 200
    assert ada.get(f"/events/{draft}").json()["live_events"]["others"] == [
        {"name": "Autumn fair", "live_until": "2027-04-03T00:00:00Z"},
    ]
    winter = event_with(ada, 10, "Winter fete")
    ada.patch(f"/events/{winter}", json={"date": "2027-04-01", "time_zone": "Europe/London"})
    assert _freeze(ada, winter) == 200
    created = ada.post("/events", json={"name": "Summer fete"}).json()
    assert [other["name"] for other in created["live_events"]["others"]] == [
        "Winter fete",  # soonest to end first
        "Autumn fair",
    ]
    # Nothing to say for a locked event or a paid one.
    assert ada.get(f"/events/{autumn}").json()["live_events"] is None
    paid = event_with(ada, 10, "Winter gala")
    set_plan(database_url, paid, Plan.PASS)
    assert ada.get(f"/events/{paid}").json()["live_events"] is None
    # Not worked out for the list.
    assert {event["live_events"] for event in ada.get("/events").json()} == {None}


@db
def test_me_says_which_of_the_accounts_free_events_are_live(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    assert ada.get("/me").json()["live_events"] == {"cap": 2, "others": []}
    event_with(ada, 10, "Draft fair")  # a draft holds no slot
    autumn = event_with(ada, 10, "Autumn fair")
    assert _freeze(ada, autumn) == 200
    winter = event_with(ada, 10, "Winter fete")
    ada.patch(f"/events/{winter}", json={"date": "2027-04-01", "time_zone": "Europe/London"})
    assert _freeze(ada, winter) == 200
    paid = event_with(ada, 10, "Winter gala")
    set_plan(database_url, paid, Plan.PASS)
    assert _freeze(ada, paid) == 200  # a paid event isn't a free one
    # Both slots taken, with no draft to ask about: the case New event has to say.
    assert ada.get("/me").json()["live_events"] == {
        "cap": 2,
        "others": [  # soonest to end first
            {"name": "Winter fete", "live_until": "2027-04-02T23:00:00Z"},
            {"name": "Autumn fair", "live_until": "2027-04-03T00:00:00Z"},
        ],
    }


@db
def test_an_operators_me_shows_only_their_own_live_events(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    assert _freeze(ada, event_with(ada, 10, "Spring fair")) == 200
    _refunded_with_operator(ada, database_url)
    cy = sign_in("cy@example.com")
    assert cy.get("/me").json()["live_events"]["others"] == []
    assert _freeze(cy, event_with(cy, 10, "Cy's fete")) == 200
    assert [e["name"] for e in cy.get("/me").json()["live_events"]["others"]] == ["Cy's fete"]


@db
def test_an_operator_never_sees_the_owners_live_events(sign_in: SignIn, database_url: str) -> None:
    # Only reachable by refund: an Event Pass event keeps its operators when it's moved back to
    # Free before the freeze.
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 10)
    set_plan(database_url, event_id, Plan.PASS)
    invited = ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"})
    assert invited.status_code == 201
    set_plan(database_url, event_id, Plan.FREE)
    cy = sign_in("cy@example.com")
    read = cy.get(f"/events/{event_id}").json()
    assert (read["role"], read["plan"], read["live_events"]) == ("operator", "FREE", None)
    assert ada.get(f"/events/{event_id}").json()["live_events"] is not None


@db
def test_an_event_moved_back_to_free_is_checked_again_at_the_freeze(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 10)
    set_plan(database_url, event_id, Plan.PASS)
    body = {"prize": "Hamper", "winners": 1, "batch_size": 1}
    for _ in range(4):
        assert ada.post(f"/events/{event_id}/rounds", json=body).status_code == 201
    ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"})
    set_plan(database_url, event_id, Plan.FREE)  # refunded before the freeze
    refused = ada.post(f"/events/{event_id}/entries/freeze")
    assert refused.status_code == 402
    assert refused.json()["error"]["details"]["limit"] == "rounds"
    set_plan(database_url, event_id, Plan.PASS)  # paid again: it goes live with all four
    assert _freeze(ada, event_id) == 200

    # Within the rounds, an operator is still more than Free allows.
    other = event_with(ada, 10, "Autumn fair")
    set_plan(database_url, other, Plan.PASS)
    ada.post(f"/events/{other}/operators", json={"email": "cy@example.com"})
    set_plan(database_url, other, Plan.FREE)
    refused = ada.post(f"/events/{other}/entries/freeze")
    assert refused.json()["error"]["details"]["limit"] == "operators"


@db
def test_two_free_events_going_live_at_once_take_turns_for_the_last_slot(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    assert _freeze(ada, event_with(ada, 10, "Winter fete")) == 200
    first, second = event_with(ada, 10), event_with(ada, 10, "Autumn fair")

    async def freeze_both() -> list[int]:
        engine = create_engine(database_url)
        make_session = create_sessionmaker(engine)
        async with make_session() as session:
            owner = await AccountRepository(session).get_or_create("ada@example.com")

        async def freeze(event_id: str) -> int:
            async with make_session() as session:
                events = EventService(session, owner, Outbox(), "http://app", FakeClock())
                try:
                    await EntryService(session, events, FakeClock()).freeze(uuid.UUID(event_id))
                except PlanLimitExceededError:
                    return 402
                return 200

        statuses = await asyncio.gather(freeze(first), freeze(second))
        await engine.dispose()
        return sorted(statuses)

    assert asyncio.run(freeze_both()) == [200, 402]


def _refunded_with_operator(ada: TestClient, url: str, name: str = "Gala") -> str:
    """Ada's free event with Cy as its operator: an Event Pass event refunded before its freeze."""
    event_id = event_with(ada, 10, name)
    set_plan(url, event_id, Plan.PASS)
    assert ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"}).is_success
    set_plan(url, event_id, Plan.FREE)
    return event_id


@db
def test_an_operators_lock_counts_the_owners_live_free_events(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    assert _freeze(ada, event_with(ada, 10, "Spring fair")) == 200
    assert _freeze(ada, event_with(ada, 10, "Autumn fair")) == 200
    event_id = _refunded_with_operator(ada, database_url)
    cy = sign_in("cy@example.com")
    assert _freeze(cy, event_with(cy, 10, "Cy's fete")) == 200  # the operator's own: not counted

    refused = cy.post(f"/events/{event_id}/entries/freeze")
    assert refused.status_code == 402  # Free has no operators, nor a third live event
    # Refused for its operators first, so the owner's other events' names never reach Cy.
    details = refused.json()["error"]["details"]
    assert details["limit"] == "operators" and "live" not in details
    assert cy.get(f"/events/{event_id}").json()["frozen_at"] is None

    async def seen_by_cy() -> list[str]:
        engine = create_engine(database_url)
        async with create_sessionmaker(engine)() as session:
            operator = await AccountRepository(session).get_or_create("cy@example.com")
            events = EventService(session, operator, Outbox(), "http://app", FakeClock())
            await events.authorize(uuid.UUID(event_id), Action.LOCK_LIST)
            live = await events.other_live_free_events(uuid.UUID(event_id), FakeClock()())
        await engine.dispose()
        return [event.name for event in live]

    assert asyncio.run(seen_by_cy()) == ["Autumn fair", "Spring fair"]  # Ada's, not Cy's


@db
def test_an_operators_lock_takes_the_owners_account_lock(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    first, second = event_with(ada, 10), event_with(ada, 10, "Autumn fair")
    for event_id in (first, second):
        set_plan(database_url, event_id, Plan.PASS)
        ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"})
    sign_in("cy@example.com")

    async def freeze_holding(email: str, event_id: str, *, blocked: bool) -> None:
        """Cy locks ``event_id`` while ``email``'s account row is held: ``blocked``, the freeze
        must be seen waiting on a lock (``pg_stat_activity``) until the row is let go;
        otherwise it must finish while the row is still held."""
        engine = create_engine(database_url)
        make_session = create_sessionmaker(engine)
        async with make_session() as session:
            operator = await AccountRepository(session).get_or_create("cy@example.com")
        async with engine.connect() as holder:
            await holder.execute(
                text("SELECT id FROM accounts WHERE email = :email FOR UPDATE"), {"email": email}
            )

            async def freeze() -> None:
                async with make_session() as session:
                    events = EventService(session, operator, Outbox(), "http://app", FakeClock())
                    await EntryService(session, events, FakeClock()).freeze(uuid.UUID(event_id))

            task = asyncio.create_task(freeze())
            if blocked:
                waiting = text(
                    "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'"
                    " AND datname = current_database() AND pid <> pg_backend_pid()"
                )
                for _ in range(200):  # up to 10 s for it to reach the lock
                    # The holder is inside a transaction, which caches pg_stat_activity.
                    await holder.execute(text("SELECT pg_stat_clear_snapshot()"))
                    if (await holder.execute(waiting)).scalar_one():
                        break
                    await asyncio.sleep(0.05)
                else:
                    raise AssertionError("the freeze never waited for the owner's account row")
                assert not task.done()
                await holder.rollback()
                await task
            else:
                await asyncio.wait_for(task, timeout=30)  # done with the row still held
                await holder.rollback()
        await engine.dispose()

    asyncio.run(freeze_holding("ada@example.com", first, blocked=True))
    asyncio.run(freeze_holding("cy@example.com", second, blocked=False))  # not the caller's row
    assert {ada.get(f"/events/{e}").json()["frozen_at"] is not None for e in (first, second)} == {
        True
    }


@db
def test_whoever_locks_needs_a_confirmed_email(sign_in: SignIn, database_url: str) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 10)
    set_plan(database_url, event_id, Plan.PASS)
    ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"})
    cy = sign_in("cy@example.com")

    async def unverify() -> None:
        engine = create_engine(database_url)
        async with engine.begin() as connection:
            await connection.execute(
                text("UPDATE accounts SET verified_at = NULL WHERE email = 'cy@example.com'")
            )
        await engine.dispose()

    asyncio.run(unverify())
    refused = cy.post(f"/events/{event_id}/entries/freeze")
    assert refused.status_code == 403
    assert refused.json()["error"]["code"] == "email_unverified"  # Ada's confirmed one won't do
    assert _freeze(ada, event_id) == 200


@db
def test_the_plan_is_bound_to_the_event_once_frozen(sign_in: SignIn, database_url: str) -> None:
    ada = sign_in("ada@example.com")
    event_id = event_with(ada, 10)
    set_plan(database_url, event_id, Plan.PASS)
    assert _freeze(ada, event_id) == 200
    with pytest.raises(ConflictError, match="plan can't change"):
        set_plan(database_url, event_id, Plan.FREE)

    async def bypass_the_service() -> None:
        engine = create_engine(database_url)
        async with engine.connect() as connection:
            await connection.execute(
                text("UPDATE events SET plan = 'FREE' WHERE id = :id"), {"id": event_id}
            )
        await engine.dispose()

    with pytest.raises(DBAPIError, match="the plan can't be changed"):
        asyncio.run(bypass_the_service())
    assert ada.get(f"/events/{event_id}").json()["plan"] == "PASS"
    records = [r["type"] for r in ada.get(f"/public/events/{event_id}/bundle").json()["audit"]]
    assert "plan.changed" in records


@db
@pytest.mark.parametrize(
    ("plan", "entry_limit"), [(Plan.FREE, None), (Plan.PASS, None), (Plan.CUSTOM, 9_000)]
)
def test_verification_is_the_same_on_every_plan(
    *,
    sign_in: SignIn,
    client: TestClient,
    clock: FakeClock,
    beacons: FakeBeacons,
    database_url: str,
    plan: Plan,
    entry_limit: int | None,
) -> None:
    ada = sign_in("ada@example.com")
    event_id: str = ada.post("/events", json={"name": "Spring fair"}).json()["id"]
    if plan != Plan.FREE:
        set_plan(database_url, event_id, plan, entry_limit)
    frozen_event(ada, event_id)
    add_round(ada, event_id, winners=2, batch_size=2)
    batch = revealed(ada, clock, beacons, event_id)

    # No account needed, and nothing about the plan in the way: the page, its results, the bundle.
    public = f"/public/events/{event_id}"
    assert client.get(public).status_code == 200
    version = client.get(f"{public}/version").json()
    index = client.get(f"{public}/versions/{version['version']}").json()
    result = client.get(index["batches"][0]["result"]).json()
    assert result["winners"] == [w["id"] for w in batch["winners"]]
    response = client.get(f"{public}/bundle")
    assert response.status_code == 200
    bundle = response.json()
    assert bundle["batches"][0]["winners"] == result["winners"]

    # And it verifies: the chain links up to its head, and replaying its draws gives its batches.
    records = [
        AuditRecord(
            event_id=uuid.UUID(event_id),
            seq=r["seq"],
            type=r["type"],
            at=datetime.fromisoformat(r["at"]),
            payload=r["payload"],
            prev_hash=bytes.fromhex(r["prevHash"]),
            hash=bytes.fromhex(r["hash"]),
        )
        for r in bundle["audit"]
    ]
    assert verify_chain(uuid.UUID(event_id), records).seq == bundle["upto"]
    entries = [Entry(e["id"], private_hash=e["privateHash"]) for e in bundle["entries"]["list"]]
    replayed = replay_json(bundle["raffleId"], entries, bundle["draws"])
    assert [b.winners for b in replayed] == [b["winners"] for b in bundle["batches"]]
    assert [b.commitment_hash.hex() for b in replayed] == [
        b["commitmentHash"] for b in bundle["batches"]
    ]


@db
def test_organisers_cant_set_or_change_a_plan(
    sign_in: SignIn, make_app: Callable[[], FastAPI]
) -> None:
    ada = sign_in("ada@example.com")
    event_id = ada.post("/events", json={"name": "Gala"}).json()["id"]
    for sent in ({"plan": "CUSTOM"}, {"entry_limit": 20000}, {"limits": {"entries": 20000}}):
        assert ada.patch(f"/events/{event_id}", json=sent).status_code == 422
        created = ada.post("/events", json={"name": "Fair", **sent})
        assert created.status_code == 422
    assert ada.get(f"/events/{event_id}").json()["plan"] == "FREE"

    # No route reaches a plan change but the signed Polar webhook.
    paths = {getattr(route, "path", "") for route in make_app().routes}
    assert not [p for p in paths if "grant" in p or "plan" in p or "admin" in p]
