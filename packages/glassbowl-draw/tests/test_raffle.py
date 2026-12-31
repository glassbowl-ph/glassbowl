import hashlib
import json
from pathlib import Path
from typing import Any

import pytest

from glassbowl_draw.canonical import CanonicalJSONError, canonical_json
from glassbowl_draw.merkle import entry_leaf, merkle_root, private_columns_hash
from glassbowl_draw.raffle import (
    GENESIS_HASH,
    Batch,
    BatchStatus,
    Commit,
    Disqualify,
    Entry,
    ErrorCode,
    Event,
    PriorWinners,
    Redraw,
    Replay,
    ReplayError,
    Reveal,
    Void,
    replay,
    replay_json,
)
from glassbowl_draw.sampling import first_positions
from glassbowl_draw.seed import derive_seed

VECTORS = Path(__file__).resolve().parents[3] / "vectors"
ENTRIES = [Entry(f"E-{i:02d}", {"name": f"Person {i}"}) for i in range(1, 11)]
EXCLUDE, INCLUDE = PriorWinners.EXCLUDE, PriorWinners.INCLUDE


def load_vectors() -> dict[str, Any]:
    data: dict[str, Any] = json.loads((VECTORS / "raffle.json").read_text(encoding="utf-8"))
    return data


def beacon(label: str) -> bytes:
    return hashlib.sha256(label.encode()).digest()


def commit(
    round_: int,
    batch: int,
    size: int,
    beacon_round: int,
    *,
    alternates: int | None = None,
    prior: PriorWinners = EXCLUDE,
) -> Commit:
    alts = size if alternates is None else alternates
    return Commit(round_, batch, size, alts, prior, beacon_round)


def run(events: list[Event]) -> list[Batch]:
    return replay("test-raffle", ENTRIES, events)


def parse_error(data: object) -> ReplayError:
    """The error replaying ``data`` as the only event gives: the Rust core parses each event's
    JSON just before applying it."""
    with pytest.raises(ReplayError) as caught:
        replay_json("test-raffle", ENTRIES, [data])
    assert caught.value.event_index == 0
    return caught.value


def error_code(events: list[Event]) -> ErrorCode:
    with pytest.raises(ReplayError) as caught:
        run(events)
    return caught.value.code


# --- vectors ------------------------------------------------------------------------------


@pytest.mark.parametrize("case", load_vectors()["cases"], ids=lambda c: c["name"])
def test_raffle_vectors(case: dict[str, Any]) -> None:
    data = load_vectors()
    entries = [Entry(e["id"], e["private"]) for e in data["entries"]]
    events = case["events"]
    if "error" in case:
        with pytest.raises(ReplayError) as caught:
            replay_json(data["raffleId"], entries, events)
        assert caught.value.event_index == case["error"]["eventIndex"]
        assert caught.value.code == case["error"]["code"]
    else:
        batches = replay_json(data["raffleId"], entries, events)
        assert [b.to_json() for b in batches] == case["batches"]


@pytest.mark.parametrize("case", load_vectors()["cases"], ids=lambda c: c["name"])
def test_extending_a_replay_event_by_event_matches_replaying_the_whole_log(
    case: dict[str, Any],
) -> None:
    data = load_vectors()
    entries = [Entry(e["id"], e["private"]) for e in data["entries"]]
    events = case["events"]
    state = Replay(data["raffleId"], entries)
    kept = []
    for index, event in enumerate(events):
        if index == case.get("error", {}).get("eventIndex"):
            with pytest.raises(ReplayError) as caught:
                state.copy().extend_json([event])
            assert caught.value.event_index == index
            return
        state = state.copy()  # as a server does: extend a copy, keep the original untouched
        state.extend_json([event])
        kept.append((state, [b.to_json() for b in state.batches]))
    assert state.applied == len(events)
    assert [b.to_json() for b in state.batches] == case["batches"]
    for replayed, snapshot in kept:
        assert [b.to_json() for b in replayed.batches] == snapshot


def test_a_copy_is_extended_without_changing_the_original() -> None:
    state = Replay("test-raffle", ENTRIES)
    state.extend([commit(1, 1, 2, 10)])
    committed = state.copy()
    state.extend([Reveal(1, 1, beacon("a")), Disqualify(1, "E-01", "left")])
    assert committed.batches[0].status is BatchStatus.COMMITTED
    assert committed.batches[0].winners == []
    assert committed.applied == 1
    assert state.applied == 3


def test_a_refused_event_leaves_the_replay_as_it_was() -> None:
    state = Replay("test-raffle", ENTRIES)
    state.extend([commit(1, 1, 2, 10), Reveal(1, 1, beacon("a"))])
    with pytest.raises(ReplayError):
        state.extend([commit(1, 3, 1, 20)])
    assert state.applied == 2
    state.extend([commit(1, 2, 1, 20)])
    assert state.applied == 3


def test_a_lone_surrogate_in_an_entry_id_is_refused() -> None:
    with pytest.raises(CanonicalJSONError):
        Replay("test-raffle", [Entry(chr(0xD800), {"name": "x"})])


def test_vectors_cover_the_required_scenarios() -> None:
    names = " | ".join(c["name"] for c in load_vectors()["cases"])
    for required in ("excludes earlier", "includes earlier", "redrawn", "alternates run out"):
        assert required in names
    assert "voided" in names and "recommitted" in names


# --- commitments --------------------------------------------------------------------------


def test_commitment_binds_pool_settings_and_previous_commitment() -> None:
    first, second = run(
        [commit(1, 1, 2, 100), Reveal(1, 1, beacon("a")), commit(1, 2, 3, 110, alternates=1)]
    )
    assert first.commitment == {
        "raffleId": "test-raffle",
        "round": 1,
        "batch": 1,
        "poolRoot": merkle_root([entry_leaf(e.id, e.private or {}) for e in ENTRIES]).hex(),
        "poolSize": 10,
        "batchSize": 2,
        "alternates": 2,
        "priorWinners": "EXCLUDE",
        "beaconRound": 100,
        "prevCommitmentHash": GENESIS_HASH.hex(),
    }
    assert first.commitment_hash == hashlib.sha256(canonical_json(first.commitment)).digest()
    assert second.commitment["prevCommitmentHash"] == first.commitment_hash.hex()
    assert second.commitment["poolSize"] == 8


def test_winners_are_the_first_positions_of_the_seeded_order() -> None:
    (batch,) = run([commit(1, 1, 3, 100, alternates=2), Reveal(1, 1, beacon("a"))])
    seed = derive_seed(beacon("a"), batch.commitment_hash)
    expected = [batch.pool[i] for i in first_positions(seed, len(batch.pool), 5)]
    assert batch.sequence == expected
    assert batch.winners == expected[:3]
    assert batch.status is BatchStatus.REVEALED


# --- pool rules ---------------------------------------------------------------------------


def round_two_pool(prior: PriorWinners) -> tuple[list[str], list[str]]:
    r1, r2 = run(
        [
            commit(1, 1, 3, 100),
            Reveal(1, 1, beacon("a")),
            commit(2, 1, 1, 110, prior=prior),
        ]
    )
    return r1.winners, r2.pool


def test_exclude_removes_earlier_round_winners() -> None:
    winners, pool = round_two_pool(EXCLUDE)
    assert len(pool) == 7
    assert not set(winners) & set(pool)


def test_include_draws_from_the_full_list_again() -> None:
    _, pool = round_two_pool(INCLUDE)
    assert pool == [e.id for e in ENTRIES]


def test_pool_keeps_list_order() -> None:
    r1, r2 = run([commit(1, 1, 3, 100), Reveal(1, 1, beacon("a")), commit(1, 2, 1, 110)])
    assert r2.pool == [e.id for e in ENTRIES if e.id not in r1.winners]


def test_a_redrawn_entry_is_out_for_the_round_but_back_in_the_next() -> None:
    events: list[Event] = [commit(1, 1, 2, 100), Reveal(1, 1, beacon("a"))]
    no_show = run(events)[0].winners[0]
    events += [Redraw(1, 1, no_show, "no-show"), commit(1, 2, 1, 110)]
    first, second = run(events)
    assert no_show not in first.winners
    assert first.winners[0] == first.sequence[2]  # the first alternate takes the slot
    assert no_show not in second.pool
    events += [Reveal(1, 2, beacon("b")), commit(2, 1, 1, 120)]
    assert no_show in run(events)[-1].pool  # it never won, so EXCLUDE doesn't remove it


def test_redraws_take_alternates_in_order_until_they_run_out() -> None:
    events: list[Event] = [commit(1, 1, 1, 100, alternates=2), Reveal(1, 1, beacon("a"))]
    sequence = run(events)[0].sequence
    events.append(Redraw(1, 1, sequence[0], "no-show"))
    events.append(Redraw(1, 1, sequence[1], "no-show"))
    assert run(events)[0].winners == [sequence[2]]
    events.append(Redraw(1, 1, sequence[2], "no-show"))
    assert error_code(events) is ErrorCode.ALTERNATES_EXHAUSTED


def test_voided_batches_count_for_nothing() -> None:
    batches = run(
        [
            commit(1, 1, 3, 100),
            Reveal(1, 1, beacon("a")),
            Void(1, 1, "wrong prize"),
            commit(1, 1, 3, 110),
        ]
    )
    assert batches[0].status is BatchStatus.VOIDED
    assert batches[1].pool == [e.id for e in ENTRIES]
    assert batches[1].commitment["prevCommitmentHash"] == batches[0].commitment_hash.hex()


def test_disqualified_entries_leave_the_pool_for_that_round_only() -> None:
    events: list[Event] = [
        Disqualify(1, "E-03", "staff"),
        commit(1, 1, 1, 100),
        Reveal(1, 1, beacon("a")),
        commit(2, 1, 1, 110, prior=INCLUDE),
    ]
    first, second = run(events)
    assert "E-03" not in first.pool
    assert "E-03" in second.pool


# --- sequencing errors --------------------------------------------------------------------


def test_reveal_must_match_the_open_batch() -> None:
    wrong_batch: list[Event] = [commit(1, 1, 1, 100), Reveal(1, 2, beacon("a"))]
    assert error_code(wrong_batch) is ErrorCode.OUT_OF_SEQUENCE
    assert error_code([Reveal(1, 1, beacon("a"))]) is ErrorCode.OUT_OF_SEQUENCE


def test_a_batch_is_revealed_once() -> None:
    a, b = Reveal(1, 1, beacon("a")), Reveal(1, 1, beacon("b"))
    events: list[Event] = [commit(1, 1, 1, 100), a, b]
    assert error_code(events) is ErrorCode.OUT_OF_SEQUENCE


def test_beacon_randomness_must_be_32_bytes() -> None:
    assert error_code([commit(1, 1, 1, 100), Reveal(1, 1, b"short")]) is ErrorCode.INVALID_EVENT


def test_only_winners_can_be_redrawn() -> None:
    events: list[Event] = [commit(1, 1, 1, 100), Reveal(1, 1, beacon("a"))]
    loser = next(e.id for e in ENTRIES if e.id not in run(events)[0].winners)
    assert error_code([*events, Redraw(1, 1, loser, "x")]) is ErrorCode.NOT_A_WINNER


def test_an_unrevealed_batch_cant_be_redrawn() -> None:
    unrevealed: list[Event] = [commit(1, 1, 1, 100), Redraw(1, 1, "E-01", "x")]
    assert error_code(unrevealed) is ErrorCode.OUT_OF_SEQUENCE


def test_only_the_latest_counting_batch_can_be_voided() -> None:
    events: list[Event] = [commit(1, 1, 1, 100), Reveal(1, 1, beacon("a")), commit(1, 2, 1, 110)]
    assert error_code([*events, Void(1, 1, "x")]) is ErrorCode.OUT_OF_SEQUENCE


def test_disqualify_checks_the_entry_and_the_round() -> None:
    assert error_code([Disqualify(1, "nobody", "x")]) is ErrorCode.UNKNOWN_ENTRY
    events: list[Event] = [
        commit(1, 1, 1, 100),
        Reveal(1, 1, beacon("a")),
        commit(2, 1, 1, 110),
        Disqualify(1, "E-01", "x"),
    ]
    assert error_code(events) is ErrorCode.OUT_OF_SEQUENCE


def test_error_reports_the_event_index() -> None:
    with pytest.raises(ReplayError) as caught:
        run([commit(1, 1, 1, 100), Reveal(1, 1, beacon("a")), commit(1, 3, 1, 110)])
    assert caught.value.event_index == 2


def test_error_text_names_the_code_once() -> None:
    with pytest.raises(ReplayError) as caught:
        run([commit(1, 1, 11, 100)])
    assert caught.value.code is ErrorCode.POOL_TOO_SMALL
    assert str(caught.value).startswith("event 0: POOL_TOO_SMALL: ")
    assert "POOL_TOO_SMALL" not in caught.value.message


def test_batch_settings_are_checked() -> None:
    assert error_code([commit(1, 1, 0, 100)]) is ErrorCode.INVALID_EVENT
    assert error_code([commit(1, 1, 1, 100, alternates=-1)]) is ErrorCode.INVALID_EVENT


def test_entry_ids_must_be_unique() -> None:
    with pytest.raises(ValueError, match="unique"):
        replay("r", [ENTRIES[0], ENTRIES[0]], [])


# --- parsing ------------------------------------------------------------------------------


def test_event_json_defaults_alternates_and_prior_winners() -> None:
    (batch,) = replay_json(
        "test-raffle",
        ENTRIES,
        [{"type": "commit", "round": 1, "batch": 1, "batchSize": 4, "beaconRound": 9}],
    )
    assert batch.commitment["alternates"] == 4
    assert batch.prior_winners is EXCLUDE


@pytest.mark.parametrize(
    "data",
    [
        {"type": "shuffle"},
        {"type": ["commit"]},
        {"type": "commit", "round": 1},
        {"type": "reveal", "round": 1, "batch": 1, "beaconRandomness": "not hex"},
        {
            "type": "commit",
            "round": 1,
            "batch": 1,
            "batchSize": 1,
            "beaconRound": 1,
            "priorWinners": "SOMETIMES",
        },
    ],
)
def test_event_json_rejects_malformed_events(data: dict[str, Any]) -> None:
    assert parse_error(data).code is ErrorCode.INVALID_EVENT


# --- strict validation --------------------------------------------------------------------

VALID_COMMIT = {"type": "commit", "round": 1, "batch": 1, "batchSize": 2, "beaconRound": 9}


@pytest.mark.parametrize(
    "change",
    [
        {"round": True},
        {"batch": 1.0},
        {"batchSize": "2"},
        {"beaconRound": -5},
        {"round": 0},
        {"alternates": -1},
        {"batchSize": 2**53},
        {"beaconRound": 2**53},
        {"priorWinners": "exclude"},
        {"surprise": 1},
    ],
    ids=str,
)
def test_event_json_is_strict_about_commit_fields(change: dict[str, Any]) -> None:
    assert parse_error({**VALID_COMMIT, **change}).code is ErrorCode.INVALID_EVENT


@pytest.mark.parametrize(
    "randomness",
    ["AB" * 32, "ab" * 31, "ab " * 32, "zz" * 32, 7],
    ids=["upper", "short", "spaces", "nonhex", "int"],
)
def test_event_json_requires_lowercase_hex_randomness(randomness: object) -> None:
    event = {"type": "reveal", "round": 1, "batch": 1, "beaconRandomness": randomness}
    assert parse_error(event).code is ErrorCode.INVALID_EVENT


def test_event_json_requires_string_ids_and_reasons() -> None:
    for event in (
        {"type": "disqualify", "round": 1, "entryId": 3, "reason": "x"},
        {"type": "void", "round": 1, "batch": 1, "reason": None},
    ):
        assert parse_error(event).code is ErrorCode.INVALID_EVENT


def test_invalid_values_are_reported_before_sequencing_rules() -> None:
    # The batch below is both out of sequence and invalid (batchSize 0): validity comes first.
    events: list[Event] = [commit(1, 1, 1, 100), commit(1, 2, 0, 110)]
    assert error_code(events) is ErrorCode.INVALID_EVENT


def test_directly_built_events_are_validated_too() -> None:
    assert error_code([commit(1, 1, 1, 2**53)]) is ErrorCode.INVALID_EVENT
    assert error_code([Disqualify(0, "E-01", "x")]) is ErrorCode.INVALID_EVENT


def test_disqualifying_for_a_later_round_is_allowed() -> None:
    events: list[Event] = [
        Disqualify(2, "E-01", "leaves early"),
        commit(1, 1, 1, 100),
        Reveal(1, 1, beacon("a")),
        commit(2, 1, 1, 110, prior=INCLUDE),
    ]
    first, second = run(events)
    assert "E-01" in first.pool
    assert "E-01" not in second.pool


def test_vector_invalid_events_are_rejected() -> None:
    for case in load_vectors()["invalidEvents"]:
        assert parse_error(case["event"]).code is ErrorCode.INVALID_EVENT, case["name"]


@pytest.mark.parametrize("data", [None, [1], "commit", 7])
def test_event_json_rejects_non_objects(data: object) -> None:
    assert parse_error(data).code is ErrorCode.INVALID_EVENT


@pytest.mark.parametrize("size", [2**64, -(2**64), 2**53])
def test_event_json_refuses_integers_beyond_the_safe_range(size: int) -> None:
    event = {"type": "commit", "round": 1, "batch": 1, "batchSize": size, "beaconRound": 9}
    assert parse_error(event).code is ErrorCode.INVALID_EVENT


def test_event_json_rejects_unpaired_surrogates_in_strings() -> None:
    event = {"type": "void", "round": 1, "batch": 1, "reason": chr(0xD800)}
    assert parse_error(event).code is ErrorCode.INVALID_EVENT


def test_replay_json_reports_a_malformed_event_at_its_index() -> None:
    commit = {"type": "commit", "round": 1, "batch": 1, "batchSize": 2, "beaconRound": 9}
    reveal = {"type": "reveal", "round": 1, "batch": 1, "beaconRandomness": "AB" * 32}
    with pytest.raises(ReplayError) as caught:
        replay_json("r", ENTRIES, [commit, reveal])
    assert (caught.value.code, caught.value.event_index) == (ErrorCode.INVALID_EVENT, 1)


def test_replay_json_stops_at_the_first_bad_event_in_log_order() -> None:
    early = {"type": "commit", "round": 1, "batch": 2, "batchSize": 2, "beaconRound": 9}
    with pytest.raises(ReplayError) as caught:
        replay_json("r", ENTRIES, [early, None])
    assert (caught.value.code, caught.value.event_index) == (ErrorCode.OUT_OF_SEQUENCE, 0)


@pytest.mark.parametrize("raffle_id", [7, chr(0xDC00)])
def test_raffle_id_must_be_a_valid_string(raffle_id: Any) -> None:
    with pytest.raises(ValueError, match="raffle ID"):
        replay(raffle_id, ENTRIES, [])


def test_entries_with_only_a_private_hash_replay_identically() -> None:
    events: list[Event] = [
        Commit(1, 1, 2, 2, PriorWinners.EXCLUDE, 100),
        Reveal(1, 1, hashlib.sha256(b"beacon").digest()),
    ]
    hashed = [Entry(e.id, private_hash=private_columns_hash(e.private or {})) for e in ENTRIES]
    assert replay("r", hashed, events) == replay("r", ENTRIES, events)


def test_an_entry_needs_exactly_one_of_private_and_private_hash() -> None:
    with pytest.raises(ValueError, match="exactly one"):
        replay("r", [Entry("A")], [])
    with pytest.raises(ValueError, match="exactly one"):
        replay("r", [Entry("A", {"n": "1"}, "0" * 64)], [])
