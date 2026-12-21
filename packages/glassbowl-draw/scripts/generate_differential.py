"""Random raffles and canonical values, replayed by the Python reference, for the Rust core's
differential test (``just differential``; ``crates/glassbowl-core/tests/differential.rs``).

Each run uses a fresh random seed unless one is given, and prints it, so coverage grows over
time and any mismatch can be reproduced with ``--seed``. Nothing is committed: the output goes to
a temporary file.

Logs are built by stepping a real :class:`Replay` and choosing mostly among the events it allows,
so they reach deep states (several rounds, redraws, voids, disqualifications). About one event in
ten is malformed or breaks a rule in half the logs, so the error paths are compared too; the
other half only break rules the way real logs can (a pool too small, alternates run out).
"""

import argparse
import json
import random
import secrets
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from glassbowl_draw.canonical import CanonicalJSONError, canonical_json
from glassbowl_draw.merkle import private_columns_hash
from glassbowl_draw.raffle import (
    Batch,
    BatchStatus,
    Entry,
    ReplayError,
    replay_json,
)
from glassbowl_draw.raffle import (
    Replay as ReplayState,
)

MIN_RAFFLES = 1000
LARGE_POOL = 3000
LARGE_POOL_SHARE = 0.01
MAX_SMALL_POOL = 300
MAX_EVENTS = 40
MAX_BATCH = 12
MAX_ALTERNATES = 6
MAX_BEACON_STEP = 5
RULE_BREAKING_LOGS = 0.5
MIN_BREAK_SHARE = 0.02
MAX_BREAK_SHARE = 0.15
HASHED_ENTRY_SHARE = 0.2
CANONICAL_CASES = 500
MAX_DEPTH = 3
MAX_WIDTH = 5
MAX_STRING = 12
SAFE = 2**53 - 1

# Characters that stress JCS: escapes, controls, U+2028/2029, DEL, BMP and astral (sorted by
# UTF-16, not code point). Surrogates are left out: no implementation can hold a lone one.
ALPHABET = [
    *"abcXYZ019 -_.@",
    *['"', "\\", "/", "\b", "\f", "\n", "\r", "\t", "\x00", "\x01", "\x1f", "\x7f"],
    *["\u2028", "\u2029", "\u00e9", "\u00f1", "\u674e", "\ufb01", "\ufeff", "\uffff"],
    *["\U0001f600", "\U0001f381", "\U0010ffff"],
]


def chance(rng: random.Random, share: float) -> bool:
    return rng.random() < share


def text(rng: random.Random, max_length: int = MAX_STRING) -> str:
    return "".join(rng.choice(ALPHABET) for _ in range(rng.randint(0, max_length)))


def entries_for(rng: random.Random, size: int) -> list[dict[str, Any]]:
    ids: set[str] = set()
    entries: list[dict[str, Any]] = []
    while len(entries) < size:
        entry_id = f"E-{len(entries)}" if chance(rng, 0.5) else text(rng) + str(len(entries))
        if entry_id in ids:
            continue
        ids.add(entry_id)
        columns = {text(rng): text(rng) for _ in range(rng.randint(0, 3))}
        if chance(rng, HASHED_ENTRY_SHARE):
            entries.append({"id": entry_id, "privateHash": private_columns_hash(columns)})
        else:
            entries.append({"id": entry_id, "private": columns})
    return entries


def to_entry(data: dict[str, Any]) -> Entry:
    return Entry(data["id"], private=data.get("private"), private_hash=data.get("privateHash"))


def bad_event(rng: random.Random) -> dict[str, Any]:
    """A malformed event: each shape is one the parser must refuse."""
    base: dict[str, Any] = {
        "type": "commit",
        "round": 1,
        "batch": 1,
        "batchSize": 1,
        "beaconRound": 9,
    }
    key = rng.choice(["round", "batch", "batchSize", "beaconRound"])
    reveal: dict[str, Any] = {"type": "reveal", "round": 1, "batch": 1}
    shapes: list[dict[str, Any]] = [
        {**base, key: rng.choice([True, 1.5, "1", None, -1, 0, SAFE + 1, 2**64])},
        {**base, "extra": 1},
        {k: v for k, v in base.items() if k != key},
        {**base, "type": rng.choice(["shuffle", 1, None])},
        {**reveal, "beaconRandomness": secrets.token_hex(32).upper()},
        {**reveal, "beaconRandomness": "ab" * 31},
        {"type": "void", "round": 1, "batch": 1, "reason": rng.choice([None, 3, ["x"]])},
        {**base, "priorWinners": rng.choice(["exclude", "", ["EXCLUDE"]])},
    ]
    return rng.choice(shapes)


@dataclass
class Step:
    """Where a log stands, and the next event: one the history allows, or with ``breaking`` one
    that is malformed or breaks a sequencing rule."""

    rng: random.Random
    batches: list[Batch]
    entry_ids: list[str]
    breaking: bool

    @property
    def last(self) -> Batch | None:
        return self.batches[-1] if self.batches else None

    @property
    def counting(self) -> list[Batch]:
        return [b for b in self.batches if b.status is not BatchStatus.VOIDED]

    @property
    def current(self) -> int:
        return max((b.round for b in self.counting), default=0)

    def beacon_round(self) -> int:
        previous = int(str(self.last.commitment["beaconRound"])) if self.last else 0
        if self.breaking and chance(self.rng, 0.3):  # a beacon round that isn't later
            return max(1, previous - self.rng.randint(0, MAX_BEACON_STEP))
        return previous + self.rng.randint(1, MAX_BEACON_STEP)

    def commit(self) -> dict[str, Any]:
        current = self.current
        in_current = sum(1 for b in self.counting if b.round == current)
        targets = [(current, in_current + 1), (current + 1, 1)] if current else [(1, 1)]
        round_, batch = self.rng.choice(targets)
        if self.breaking and chance(self.rng, 0.3):
            batch = max(1, batch + self.rng.choice([1, -1]))
        event: dict[str, Any] = {
            "type": "commit",
            "round": round_,
            "batch": batch,
            "batchSize": self.rng.randint(1, MAX_BATCH),
            "beaconRound": self.beacon_round(),
        }
        if chance(self.rng, 0.7):
            event["alternates"] = self.rng.randint(0, MAX_ALTERNATES)
        same_round = [b for b in self.counting if b.round == round_]
        if same_round and not (self.breaking and chance(self.rng, 0.3)):
            event["priorWinners"] = str(same_round[0].prior_winners)
        elif chance(self.rng, 0.8):
            event["priorWinners"] = self.rng.choice(["EXCLUDE", "INCLUDE"])
        return event

    def reveal(self) -> dict[str, Any]:
        last = self.last
        assert last is not None
        return {
            "type": "reveal",
            "round": last.round,
            "batch": last.batch,
            "beaconRandomness": self.rng.randbytes(32).hex(),
        }

    def void(self) -> dict[str, Any]:
        target = self.counting[-1] if self.counting and not self.breaking else self.last
        assert target is not None
        reason = text(self.rng)
        return {"type": "void", "round": target.round, "batch": target.batch, "reason": reason}

    def redraw(self) -> dict[str, Any]:
        last = self.last
        assert last is not None
        winners = last.winners if last.winners and not self.breaking else self.entry_ids
        return {
            "type": "redraw",
            "round": last.round,
            "batch": last.batch,
            "entryId": self.rng.choice(winners),
            "reason": text(self.rng),
        }

    def disqualify(self) -> dict[str, Any]:
        if self.breaking:
            entry_id = self.rng.choice([*self.entry_ids, text(self.rng) + "?"])
            round_ = max(1, self.current + self.rng.choice([0, 1, -1]))
        else:
            current_winners = {
                w for b in self.counting if b.round == self.current for w in b.winners
            }
            eligible = [i for i in self.entry_ids if i not in current_winners] or self.entry_ids
            entry_id, round_ = self.rng.choice(eligible), max(1, self.current)
        reason = text(self.rng)
        return {"type": "disqualify", "round": round_, "entryId": entry_id, "reason": reason}

    def next_event(self) -> dict[str, Any]:
        if self.breaking:
            moves = [self.commit, self.disqualify]
            moves += [self.reveal, self.void, self.redraw] if self.batches else []
            return bad_event(self.rng) if chance(self.rng, 0.3) else self.rng.choice(moves)()
        last = self.last
        if last is None:
            moves = [self.commit, self.commit, self.commit, self.disqualify]
        elif last.status is BatchStatus.COMMITTED:
            moves = [self.reveal, self.reveal, self.reveal, self.void]
        elif last.status is BatchStatus.REVEALED:
            moves = [self.commit, self.commit, self.redraw, self.redraw, self.disqualify, self.void]
        else:
            moves = [self.commit, self.commit, self.disqualify]
            moves += [self.void] if self.counting else []
        return self.rng.choice(moves)()


def raffle_case(rng: random.Random) -> dict[str, Any]:
    size = LARGE_POOL if chance(rng, LARGE_POOL_SHARE) else rng.randint(1, MAX_SMALL_POOL)
    entries = entries_for(rng, size)
    raffle_id = text(rng) if chance(rng, 0.5) else secrets.token_hex(8)
    state = ReplayState(raffle_id, [to_entry(e) for e in entries])
    ids = [e["id"] for e in entries]
    events: list[dict[str, Any]] = []
    breaks = chance(rng, RULE_BREAKING_LOGS)
    break_share = rng.uniform(MIN_BREAK_SHARE, MAX_BREAK_SHARE) if breaks else 0.0
    for _ in range(rng.randint(1, MAX_EVENTS)):
        event = Step(rng, state.batches, ids, chance(rng, break_share)).next_event()
        events.append(event)
        try:
            state.extend_json([event])
        except ReplayError:
            break  # the log ends at the first refused event
    case: dict[str, Any] = {"raffleId": raffle_id, "entries": entries, "events": events}
    try:
        batches = replay_json(raffle_id, [to_entry(e) for e in entries], events)
        case["batches"] = [b.to_json() for b in batches]
    except ReplayError as error:
        case["error"] = {"eventIndex": error.event_index, "code": str(error.code)}
    return case


def random_value(rng: random.Random, depth: int = 0) -> Any:
    kinds = ["str", "bool", "int", "edge"] + (["list", "object"] if depth < MAX_DEPTH else [])
    match rng.choice(kinds):
        case "str":
            return text(rng)
        case "bool":
            return chance(rng, 0.5)
        case "int":
            return rng.randint(-SAFE, SAFE)
        case "edge":  # mostly outside the domain, so both sides must refuse it
            return rng.choice([SAFE, -SAFE, 0, SAFE + 1, -SAFE - 1, 2**64, 1.5, -0.0, None])
        case "list":
            return [random_value(rng, depth + 1) for _ in range(rng.randint(0, MAX_WIDTH))]
        case _:
            width = rng.randint(0, MAX_WIDTH)
            return {text(rng): random_value(rng, depth + 1) for _ in range(width)}


def canonical_case(rng: random.Random) -> dict[str, Any]:
    value = random_value(rng)
    try:
        return {"input": value, "canonical": canonical_json(value).decode("utf-8")}
    except CanonicalJSONError:
        return {"input": value, "canonical": None}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--count", type=int, default=MIN_RAFFLES)
    parser.add_argument("--seed", type=int, default=None)
    args = parser.parse_args()
    seed = args.seed if args.seed is not None else secrets.randbits(63)
    print(f"differential seed {seed} ({args.count} raffles)", file=sys.stderr)
    rng = random.Random(seed)
    cases = {
        "seed": seed,
        "raffles": [raffle_case(rng) for _ in range(args.count)],
        "canonical": [canonical_case(rng) for _ in range(CANONICAL_CASES)],
    }
    args.out.write_text(json.dumps(cases, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
