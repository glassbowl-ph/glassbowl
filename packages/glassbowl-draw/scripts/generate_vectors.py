"""Regenerate the shared test vectors in ``vectors/``, computed by the Rust core through
``glassbowl_draw`` (the only implementation since #109).

Run with ``just vectors``. Vectors are part of the ``glassbowl-draw/v1`` contract: once published,
a changed file means changed behaviour, which needs a new algorithm version (see CLAUDE.md).
"""

import hashlib
import json
from pathlib import Path
from typing import Any

from glassbowl_draw import ALGORITHM
from glassbowl_draw.canonical import CanonicalJSONError, canonical_json
from glassbowl_draw.merkle import entry_leaf, merkle_root
from glassbowl_draw.raffle import Entry, ReplayError, replay_json
from glassbowl_draw.sampling import RandomStream, first_positions, uniform
from glassbowl_draw.seed import derive_seed

VECTORS = Path(__file__).resolve().parents[3] / "vectors"

RAFFLE_ID = "7d4f1c2a-9b3e-4f60-8a15-2c6e9d0b3f71"
"""A UUID, as the server uses each event's ID as the raffle ID: its tests can pin an event to it
and match these vectors byte for byte."""

# RFC 6962 reference leaves, as used by transparency-dev/merkle (testonly/constants.go).
REFERENCE_LEAVES = [
    "",
    "00",
    "10",
    "2021",
    "3031",
    "40414243",
    "5051525354555657",
    "606162636465666768696a6b6c6d6e6f",
]

SMALL_POOL = [
    {"id": "E-0001", "private": {"name": "Ana Santos", "email": "ana@example.com"}},
    {"id": "E-0002", "private": {"name": "José Ñúñez", "email": "jose@example.com"}},
    {"id": "E-0003", "private": {"name": "Zoë Ødegård", "table": "7"}},
    {"id": "E-0004", "private": {}},
    {"id": "Ticket 0005", "private": {"name": "李雷", "phone": "+44 20 7946 0005"}},
    {"id": "E-0006", "private": {"name": "Volunteer desk"}},
    {"id": "E-0007", "private": {"name": "Door prize box 🎁"}},
]


def pool_case(name: str, entries: list[dict[str, Any]], *, with_leaves: bool) -> dict[str, Any]:
    leaves = [entry_leaf(e["id"], e["private"]) for e in entries]
    case: dict[str, Any] = {"name": name, "entries": entries}
    if with_leaves:
        case["leaves"] = [leaf.hex() for leaf in leaves]
    case["root"] = merkle_root(leaves).hex()
    return case


def merkle_vectors() -> dict[str, Any]:
    reference = [bytes.fromhex(leaf) for leaf in REFERENCE_LEAVES]
    large = [{"id": f"E-{i:04d}", "private": {"name": f"Entry {i}"}} for i in range(1, 1001)]
    return {
        "algorithm": ALGORITHM,
        "description": (
            "Merkle root of an entry pool (RFC 9162 style). treeHashing checks the tree alone "
            "against RFC 6962 reference values; pools check leaf encoding and the tree together. "
            "Hex strings are lowercase; leaves are the leaf bytes before hashing."
        ),
        "treeHashing": [
            {"leaves": REFERENCE_LEAVES[:n], "root": merkle_root(reference[:n]).hex()}
            for n in range(1, len(reference) + 1)
        ],
        "pools": [
            *(pool_case(f"{n} entries", SMALL_POOL[:n], with_leaves=True) for n in (1, 2, 3, 7)),
            pool_case("1000 entries", large, with_leaves=False),
        ],
    }


class _ListSource:
    def __init__(self, values: list[int]) -> None:
        self.values, self.consumed = values, 0

    def next_u64(self) -> int:
        self.consumed += 1
        return self.values[self.consumed - 1]


def _test_hash(label: str) -> bytes:
    return hashlib.sha256(label.encode()).digest()


def sequence_vectors() -> dict[str, Any]:
    u64_max = 2**64 - 1
    crafted = [
        # n, u64 values offered in order; the last one is accepted.
        (3, [u64_max, u64_max - 1]),
        (7, [u64_max, u64_max - 1, u64_max - 2]),
        (7, [u64_max - 3]),
        (1, [u64_max]),
        # Worst case: almost half of all u64 values are rejected (limit is 2**63 + 1).
        (2**63 + 1, [2**63 + 1, u64_max, 2**63]),
    ]
    uniform_cases = []
    for n, values in crafted:
        source = _ListSource(values)
        result = uniform(source, n)
        assert source.consumed == len(values)
        uniform_cases.append({"n": str(n), "u64s": [str(v) for v in values], "result": str(result)})

    draws = []
    for index in (1, 2, 3):
        beacon, commitment = _test_hash(f"beacon {index}"), _test_hash(f"commitment {index}")
        seed = derive_seed(beacon, commitment)
        stream = RandomStream(seed)
        blocks = [stream.next_block() for _ in range(3)]
        u64s_stream = RandomStream(seed)
        draws.append(
            {
                "beaconRandomness": beacon.hex(),
                "commitmentHash": commitment.hex(),
                "seed": seed.hex(),
                "blocks": [block.hex() for block in blocks],
                "u64s": [str(u64s_stream.next_u64()) for _ in range(8)],
                "orders": [
                    {"poolSize": size, "positions": first_positions(seed, size, min(size, 12))}
                    for size in (1, 2, 3, 7, 12, 100, 1000)
                ],
            }
        )
    return {
        "algorithm": ALGORITHM,
        "description": (
            "Seed derivation, the HMAC-SHA256 stream, uniform(n) by rejection, and the first "
            "positions of a partial Fisher-Yates shuffle. u64 values and n are decimal strings "
            "(they exceed 2^53). Positions are 0-based leaf indices; each order lists the first "
            "min(poolSize, 12) positions."
        ),
        "uniform": uniform_cases,
        "draws": draws,
    }


RAFFLE_ENTRIES: list[dict[str, Any]] = [
    {"id": f"E-{i:04d}", "private": {"name": name}}
    for i, name in enumerate(
        [
            "Ana Santos",
            "Ben Okafor",
            "Chen Wei",
            "Dana Reyes",
            "Émile Laurent",
            "Fatima Zahra",
            "Gus Novak",
            "Hana Sato",
            "Ivo Petrov",
            "Júlia Costa",
        ],
        start=1,
    )
]


def _beacon(label: str) -> str:
    return _test_hash(f"beacon {label}").hex()


def _commit(round_: int, batch: int, size: int, beacon_round: int, **extra: Any) -> dict[str, Any]:
    event = {"type": "commit", "round": round_, "batch": batch, "batchSize": size}
    return {**event, **extra, "beaconRound": beacon_round}


def _reveal(round_: int, batch: int, label: str) -> dict[str, Any]:
    return {"type": "reveal", "round": round_, "batch": batch, "beaconRandomness": _beacon(label)}


def _run(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    entries = [Entry(e["id"], e["private"]) for e in RAFFLE_ENTRIES]
    return [b.to_json() for b in replay_json(RAFFLE_ID, entries, events)]


def _winner(events: list[dict[str, Any]], slot: int) -> str:
    """The current winner in ``slot`` of the latest batch after ``events``: lets a scenario redraw
    a real winner without hard-coding the draw's outcome."""
    winners: list[str] = _run(events)[-1]["winners"]
    return winners[slot]


def _redraw(events: list[dict[str, Any]], slot: int, reason: str) -> dict[str, Any]:
    last = _run(events)[-1]
    return {
        "type": "redraw",
        "round": last["round"],
        "batch": last["batch"],
        "entryId": _winner(events, slot),
        "reason": reason,
    }


type Scenario = tuple[str, list[dict[str, Any]]]


def _scenarios() -> list[Scenario]:
    """Every replay case: the rules at work, then the events they refuse."""
    return _rule_scenarios() + _error_scenarios()


def _rule_scenarios() -> list[Scenario]:
    scenarios: list[Scenario] = []

    exclude = [
        _commit(1, 1, 2, 1000),
        _reveal(1, 1, "r1b1"),
        _commit(1, 2, 2, 1010),
        _reveal(1, 2, "r1b2"),
        _commit(2, 1, 3, 1020, priorWinners="EXCLUDE"),
        _reveal(2, 1, "r2b1"),
    ]
    scenarios.append(("two rounds, round 2 excludes earlier winners", exclude))
    include = [*exclude[:4], _commit(2, 1, 3, 1020, priorWinners="INCLUDE"), _reveal(2, 1, "r2b1")]
    scenarios.append(("two rounds, round 2 includes earlier winners", include))

    redraw = [_commit(1, 1, 3, 2000, alternates=2), _reveal(1, 1, "redraw")]
    redraw.append(_redraw(redraw, 1, "no-show"))
    redraw += [_commit(1, 2, 2, 2010), _reveal(1, 2, "redraw b2")]
    scenarios.append(("a no-show is redrawn and stays out for the round", redraw))

    exhausted = [_commit(1, 1, 2, 3000, alternates=1), _reveal(1, 1, "exhausted")]
    exhausted.append(_redraw(exhausted, 0, "no-show"))
    exhausted.append(_redraw(exhausted, 1, "ineligible"))
    scenarios.append(("alternates run out", exhausted))

    capped = [
        _commit(1, 1, 4, 3500),
        _reveal(1, 1, "capped b1"),
        _commit(1, 2, 3, 3510, alternates=5),
        _reveal(1, 2, "capped b2"),
    ]
    scenarios.append(("alternates are capped by the pool size", capped))

    void = [
        _commit(1, 1, 2, 4000),
        {"type": "void", "round": 1, "batch": 1, "reason": "drand unavailable"},
        _commit(1, 1, 2, 4010),
        _reveal(1, 1, "void b1"),
        {"type": "void", "round": 1, "batch": 1, "reason": "wrong prize announced"},
        _commit(1, 1, 2, 4020),
        _reveal(1, 1, "void b1 again"),
    ]
    scenarios.append(("a batch is voided before and after its reveal, then recommitted", void))

    void_round = [
        _commit(1, 1, 2, 4500),
        _reveal(1, 1, "vr b1"),
        _commit(1, 2, 2, 4510),
        _reveal(1, 2, "vr b2"),
        {"type": "void", "round": 1, "batch": 2, "reason": "round voided"},
        {"type": "void", "round": 1, "batch": 1, "reason": "round voided"},
        _commit(1, 1, 3, 4520),
        _reveal(1, 1, "vr b1 again"),
    ]
    scenarios.append(("a whole round is voided batch by batch, then redrawn", void_round))

    disqualified = [
        {"type": "disqualify", "round": 1, "entryId": "E-0003", "reason": "staff"},
        _commit(1, 1, 3, 5000),
        _reveal(1, 1, "dq"),
        {"type": "disqualify", "round": 2, "entryId": "E-0003", "reason": "staff"},
        _commit(2, 1, 3, 5010, priorWinners="INCLUDE"),
        _reveal(2, 1, "dq r2"),
    ]
    scenarios.append(("disqualified entries leave the pool for their round", disqualified))
    return scenarios


def _error_scenarios() -> list[Scenario]:
    errors: list[Scenario] = [
        ("error: a batch number is skipped", [_commit(1, 2, 2, 100)]),
        (
            "error: commit before the previous batch is revealed",
            [_commit(1, 1, 2, 100), _commit(1, 2, 2, 110)],
        ),
        (
            "error: the beacon round is not later than the previous commit",
            [_commit(1, 1, 2, 100), _reveal(1, 1, "e"), _commit(1, 2, 2, 100)],
        ),
        (
            "error: priorWinners changes within a round",
            [
                _commit(1, 1, 2, 100),
                _reveal(1, 1, "e"),
                _commit(2, 1, 2, 110, priorWinners="INCLUDE"),
                _reveal(2, 1, "e2"),
                _commit(2, 2, 2, 120, priorWinners="EXCLUDE"),
            ],
        ),
        ("error: the batch is larger than the pool", [_commit(1, 1, 11, 100)]),
    ]
    closed = [_commit(1, 1, 2, 100), _reveal(1, 1, "e"), _commit(1, 2, 2, 110)]
    closed.append({**_redraw(closed[:2], 0, "late no-show"), "round": 1, "batch": 1})
    errors.append(("error: redraws close when the next batch is committed", closed))
    won = [_commit(1, 1, 2, 100), _reveal(1, 1, "e")]
    won.append({"type": "disqualify", "round": 1, "entryId": _winner(won, 0), "reason": "x"})
    errors.append(("error: a winner can't be disqualified, only redrawn", won))
    unknown = [{"type": "disqualify", "round": 1, "entryId": "E-9999", "reason": "x"}]
    errors.append(("error: disqualifying an entry that isn't in the list", unknown))
    not_won = [_commit(1, 1, 2, 100), _reveal(1, 1, "e")]
    loser = next(e["id"] for e in RAFFLE_ENTRIES if e["id"] not in _run(not_won)[-1]["winners"])
    not_won.append({"type": "redraw", "round": 1, "batch": 1, "entryId": loser, "reason": "x"})
    errors.append(("error: only a current winner can be redrawn", not_won))
    replaced = [_commit(1, 1, 2, 100, alternates=2), _reveal(1, 1, "e")]
    first = _winner(replaced, 0)
    replaced.append(_redraw(replaced, 0, "no-show"))
    replaced.append({**replaced[-1], "entryId": first, "reason": "again"})
    errors.append(("error: a replaced winner can't be redrawn again", replaced))
    return errors


def _invalid_events() -> list[dict[str, Any]]:
    """Malformed events every implementation must reject with INVALID_EVENT, before any rule."""
    commit = {"type": "commit", "round": 1, "batch": 1, "batchSize": 2, "beaconRound": 9}
    reveal = {"type": "reveal", "round": 1, "batch": 1, "beaconRandomness": "ab" * 32}
    cases = [
        ("unknown type", {"type": "shuffle", "round": 1}),
        ("type not a string", {"type": ["commit"], "round": 1}),
        ("missing field", {k: v for k, v in commit.items() if k != "beaconRound"}),
        ("unknown field", {**commit, "batchsize": 2}),
        ("boolean for an integer", {**commit, "round": True}),
        ("non-integer number", {**commit, "batch": 1.5}),
        ("number as a string", {**commit, "batchSize": "2"}),
        ("round 0", {**commit, "round": 0}),
        ("batchSize 0", {**commit, "batchSize": 0}),
        ("negative alternates", {**commit, "alternates": -1}),
        ("integer above 2^53 - 1", {**commit, "beaconRound": 2**53}),
        ("unknown priorWinners", {**commit, "priorWinners": "exclude"}),
        ("priorWinners not a string", {**commit, "priorWinners": ["EXCLUDE"]}),
        ("uppercase hex", {**reveal, "beaconRandomness": "AB" * 32}),
        ("randomness not 32 bytes", {**reveal, "beaconRandomness": "ab" * 31}),
        ("entryId not a string", {"type": "disqualify", "round": 1, "entryId": 7, "reason": "x"}),
        ("reason not a string", {"type": "void", "round": 1, "batch": 1, "reason": None}),
    ]
    for name, event in cases:
        try:
            replay_json(RAFFLE_ID, [], [event])
        except ReplayError as error:
            assert (error.code, error.event_index) == ("INVALID_EVENT", 0), (name, error.code)
        else:  # pragma: no cover - guards the generator itself
            raise AssertionError(f"{name} was accepted")
    return [{"name": name, "event": event} for name, event in cases]


def raffle_vectors() -> dict[str, Any]:
    cases = []
    for name, events in _scenarios():
        case: dict[str, Any] = {"name": name, "events": events}
        try:
            case["batches"] = _run(events)
        except ReplayError as error:
            case["error"] = {"eventIndex": error.event_index, "code": str(error.code)}
        expects_error = name.startswith("error:") or name == "alternates run out"
        assert ("error" in case) == expects_error, f"unexpected outcome for {name!r}: {case}"
        cases.append(case)
    return {
        "algorithm": ALGORITHM,
        "description": (
            "Replays of whole raffles from their event logs. Every case uses raffleId and entries "
            "below. Each case lists the events and either every batch (in commit order, voided "
            "ones included) or the error: the 0-based index of the rejected event and its code. "
            "invalidEvents are malformed events that must be rejected with INVALID_EVENT."
        ),
        "raffleId": RAFFLE_ID,
        "entries": RAFFLE_ENTRIES,
        "cases": cases,
        "invalidEvents": _invalid_events(),
    }


def canonical_vectors() -> dict[str, Any]:
    accept: list[tuple[str, Any]] = [
        ("keys sorted, no whitespace", {"b": [1, True, False], "a": {"z": "", "y": []}}),
        ("UTF-16 key order: surrogate pair first", {chr(0xFB01): 1, chr(0x1F600): 2, "a": 3}),
        ("non-ASCII strings stay UTF-8", {"name": "José Ñúñez 李雷 🎁"}),
        ("escapes", {"s": 'quote " backslash \\ newline \n tab \t nul \u0000 del \u007f'}),
        ("U+2028 and U+2029 are not escaped", {"s": chr(0x2028) + chr(0x2029)}),
        ("integer limits", {"max": 2**53 - 1, "min": -(2**53 - 1), "zero": 0}),
        ("empty containers", {"o": {}, "a": []}),
    ]
    reject: list[tuple[str, Any]] = [
        ("non-integer number", {"v": 1.5}),
        ("integer above 2^53 - 1", {"v": 2**53}),
        ("integer below -(2^53 - 1)", {"v": -(2**53)}),
        ("null", {"v": None}),
    ]
    accepted = [
        {"name": name, "input": value, "canonical": canonical_json(value).decode()}
        for name, value in accept
    ]
    rejected = []
    for name, value in reject:
        try:
            canonical_json(value)
        except CanonicalJSONError:
            rejected.append({"name": name, "input": value})
        else:  # pragma: no cover - guards the generator itself
            raise AssertionError(f"{name} was accepted")
    return {
        "algorithm": ALGORITHM,
        "description": (
            "Canonical JSON (RFC 8785) with the glassbowl value domain: strings, booleans, "
            "integers within ±(2^53 - 1), arrays and objects. accept lists inputs and their exact "
            "canonical text (UTF-8); reject lists inputs the encoder must refuse."
        ),
        "accept": accepted,
        "reject": rejected,
    }


def write(name: str, data: dict[str, Any]) -> None:
    path = VECTORS / name
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {path.relative_to(VECTORS.parent)}")


if __name__ == "__main__":
    write("merkle.json", merkle_vectors())
    write("sequence.json", sequence_vectors())
    write("canonical.json", canonical_vectors())
    write("raffle.json", raffle_vectors())
