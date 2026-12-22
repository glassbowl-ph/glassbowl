"""The public engine (the Rust core, through the binding) against the Python reference in
``glassbowl_draw._reference``, which stays the oracle until #109. The vector tests already pin
the binding's output; these check that both engines also agree on errors, copies and values
outside the domain."""

import hashlib
import json
from pathlib import Path
from typing import Any

import pytest

from glassbowl_draw import canonical, merkle, raffle
from glassbowl_draw._reference import canonical as ref_canonical
from glassbowl_draw._reference import merkle as ref_merkle
from glassbowl_draw._reference import raffle as ref_raffle
from glassbowl_draw.raffle import Entry, ErrorCode, ReplayError

VECTORS = json.loads(
    (Path(__file__).resolve().parents[3] / "vectors" / "raffle.json").read_text(encoding="utf-8")
)
ENTRIES = [Entry(e["id"], e["private"]) for e in VECTORS["entries"]]
RAFFLE_ID = VECTORS["raffleId"]
# Their messages name the offending value in each engine's own words; codes still match.
WORDED_DIFFERENTLY = {ErrorCode.INVALID_EVENT, ErrorCode.UNKNOWN_ENTRY}


def randomness(label: str) -> str:
    return hashlib.sha256(label.encode()).hexdigest()


def outcome(engine: Any, events: list[dict[str, Any]]) -> Any:
    try:
        return [b.to_json() for b in engine.replay_json(RAFFLE_ID, ENTRIES, events)]
    except ReplayError as error:
        if error.code in WORDED_DIFFERENTLY:
            return (error.code, error.event_index)
        return (error.code, error.event_index, str(error))


def commit(round_: int, batch: int, size: int, beacon: int, **extra: Any) -> dict[str, Any]:
    return {
        "type": "commit",
        "round": round_,
        "batch": batch,
        "batchSize": size,
        "beaconRound": beacon,
        **extra,
    }


def reveal(round_: int, batch: int) -> dict[str, Any]:
    beacon = randomness(f"{round_}/{batch}")
    return {"type": "reveal", "round": round_, "batch": batch, "beaconRandomness": beacon}


FIRST = [commit(1, 1, 3, 100, alternates=4), reveal(1, 1)]
LOSER = next(
    e.id
    for e in ENTRIES
    if e.id not in ref_raffle.replay_json(RAFFLE_ID, ENTRIES, FIRST)[0].winners
)
STEPPED = [
    *FIRST,
    {"type": "disqualify", "round": 1, "entryId": LOSER, "reason": "left early"},
    commit(1, 2, 2, 110),
    {"type": "void", "round": 1, "batch": 2, "reason": "beacon missed"},
    commit(1, 2, 2, 120),
    reveal(1, 2),
    commit(2, 1, 4, 130, priorWinners="INCLUDE", alternates=2),
    reveal(2, 1),
]


def redraws(engine: Any) -> list[dict[str, Any]]:
    """Redraw the last batch's first winner, then each replacement in turn, until the alternates
    run out (ALTERNATES_EXHAUSTED)."""
    state = engine.Replay(RAFFLE_ID, ENTRIES)
    state.extend_json(STEPPED)
    target = state.batches[-1].winners[0]
    events: list[dict[str, Any]] = []
    while True:
        event = {"type": "redraw", "round": 2, "batch": 1, "entryId": target, "reason": "absent"}
        events.append(event)
        try:
            state.extend_json([event])
        except ReplayError as error:
            assert error.code is ErrorCode.ALTERNATES_EXHAUSTED
            return events
        target = state.batches[-1].replacements[-1].replaced_by


@pytest.mark.parametrize("case", VECTORS["cases"], ids=lambda c: c["name"])
def test_both_engines_agree_on_every_vector(case: dict[str, Any]) -> None:
    assert outcome(raffle, case["events"]) == outcome(ref_raffle, case["events"])


@pytest.mark.parametrize("case", VECTORS["invalidEvents"], ids=lambda c: c["name"])
def test_both_engines_refuse_the_same_invalid_events(case: dict[str, Any]) -> None:
    events = [case["event"]]
    assert outcome(raffle, events) == outcome(ref_raffle, events)


@pytest.mark.parametrize("cut", range(1, len(STEPPED) + 4))
def test_both_engines_agree_through_redraws_voids_and_disqualifications(cut: int) -> None:
    events = (STEPPED + redraws(ref_raffle))[:cut]
    assert redraws(raffle) == redraws(ref_raffle)
    assert outcome(raffle, events) == outcome(ref_raffle, events)


@pytest.mark.parametrize(
    "event",
    [
        commit(1, 2, 1, 100),  # OUT_OF_SEQUENCE
        commit(1, 1, 11, 100),  # POOL_TOO_SMALL
        reveal(1, 1),  # OUT_OF_SEQUENCE: nothing committed
        {"type": "redraw", "round": 1, "batch": 1, "entryId": "E-0001", "reason": "x"},
    ],
)
def test_both_engines_word_rule_errors_the_same(event: dict[str, Any]) -> None:
    assert outcome(raffle, [event]) == outcome(ref_raffle, [event])


def test_a_copy_extends_without_changing_the_original() -> None:
    original = raffle.Replay(RAFFLE_ID, ENTRIES)
    original.extend_json(STEPPED[:2])
    before = [b.to_json() for b in original.batches]
    copy = original.copy()
    copy.extend_json(STEPPED[2:])

    assert [b.to_json() for b in original.batches] == before
    assert original.applied == 2
    reference = ref_raffle.replay_json(RAFFLE_ID, ENTRIES, STEPPED)
    assert [b.to_json() for b in copy.batches] == [b.to_json() for b in reference]


def test_a_refused_event_leaves_the_replay_as_it_was() -> None:
    state = raffle.Replay(RAFFLE_ID, ENTRIES)
    state.extend_json(STEPPED[:2])
    with pytest.raises(ReplayError):
        state.extend_json([commit(1, 3, 1, 200)])
    assert state.applied == 2
    state.extend_json(STEPPED[2:4])
    assert state.applied == 4


SURROGATE = "\ud800"


def test_a_lone_surrogate_is_refused_in_canonical_json() -> None:
    for encode, error in [
        (canonical.canonical_json, canonical.CanonicalJSONError),
        (ref_canonical.canonical_json, ref_canonical.CanonicalJSONError),
    ]:
        with pytest.raises(error):
            encode({"name": SURROGATE})
        with pytest.raises(error):
            encode({SURROGATE: "x"})


def test_a_lone_surrogate_is_refused_in_an_entry_id() -> None:
    entries = [Entry(SURROGATE, {"name": "x"})]
    with pytest.raises(canonical.CanonicalJSONError):
        raffle.Replay(RAFFLE_ID, entries)
    with pytest.raises(ref_canonical.CanonicalJSONError):
        ref_raffle.Replay(RAFFLE_ID, entries)


def test_a_lone_surrogate_is_refused_in_an_event() -> None:
    event = {"type": "void", "round": 1, "batch": 1, "reason": SURROGATE}
    events = [commit(1, 1, 1, 100), event]
    with pytest.raises((ReplayError, canonical.CanonicalJSONError)):
        raffle.replay_json(RAFFLE_ID, ENTRIES, events)
    with pytest.raises((ReplayError, ref_canonical.CanonicalJSONError)):
        ref_raffle.replay_json(RAFFLE_ID, ENTRIES, events)


@pytest.mark.parametrize("value", [2**64, 2**53, True, 1.0, None])
def test_values_outside_the_domain_are_refused_by_both(value: object) -> None:
    for encode, error in [
        (canonical.canonical_json, canonical.CanonicalJSONError),
        (ref_canonical.canonical_json, ref_canonical.CanonicalJSONError),
    ]:
        if value is True:
            assert encode({"v": value}) == b'{"v":true}'
            continue
        with pytest.raises(error):
            encode({"v": value})  # type: ignore[dict-item]


@pytest.mark.parametrize("value", [2**64, True, 1.0, "1"])
def test_bad_numbers_in_events_are_refused_by_both(value: object) -> None:
    events = [commit(1, 1, value, 100)]  # type: ignore[arg-type]
    assert outcome(raffle, events) == outcome(ref_raffle, events)
    assert outcome(raffle, events)[0] is ErrorCode.INVALID_EVENT


def test_merkle_roots_match_the_reference() -> None:
    leaves = [merkle.entry_leaf(e.id, e.private or {}) for e in ENTRIES]
    ref_leaves = [ref_merkle.entry_leaf(e.id, e.private or {}) for e in ENTRIES]
    assert leaves == ref_leaves
    for count in range(1, len(leaves) + 1):
        assert merkle.merkle_root(leaves[:count]) == ref_merkle.merkle_root(ref_leaves[:count])
