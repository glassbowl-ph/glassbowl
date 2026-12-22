"""Replay a ``generate_differential.py`` cases file through the public ``glassbowl_draw`` API (the
Rust core, through the binding) and compare it with the Python reference's answers, as
``crates/glassbowl-core/tests/differential.rs`` does for the core alone. Run by
``just differential``.

Batches are compared as JSON and refused logs by error code and event index; messages are left
out, as some differ in wording between the engines.
"""

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from glassbowl_draw.canonical import CanonicalJSONError, canonical_json
from glassbowl_draw.raffle import Entry, ReplayError, replay_json

MIN_RAFFLES = 1000


def raffle_result(case: dict[str, Any]) -> dict[str, Any]:
    entries = [
        Entry(e["id"], private=e.get("private"), private_hash=e.get("privateHash"))
        for e in case["entries"]
    ]
    try:
        batches = replay_json(case["raffleId"], entries, case["events"])
    except ReplayError as error:
        return {"error": {"eventIndex": error.event_index, "code": str(error.code)}}
    return {"batches": [b.to_json() for b in batches]}


def expected(case: dict[str, Any]) -> dict[str, Any]:
    if "error" in case:
        return {"error": case["error"]}
    return {"batches": case["batches"]}


def canonical_result(value: Any) -> str | None:
    try:
        return canonical_json(value).decode("utf-8")
    except CanonicalJSONError:
        return None


def differences(cases: dict[str, Any]) -> list[str]:
    seed = cases["seed"]
    found = [
        f"raffle {i} differs (seed {seed})"
        for i, case in enumerate(cases["raffles"])
        if raffle_result(case) != expected(case)
    ]
    found += [
        f"canonical case {i} differs (seed {seed})"
        for i, case in enumerate(cases["canonical"])
        if canonical_result(case["input"]) != case["canonical"]
    ]
    return found


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("cases", type=Path)
    args = parser.parse_args()
    cases = json.loads(args.cases.read_text(encoding="utf-8"))
    if len(cases["raffles"]) < MIN_RAFFLES:
        print(f"only {len(cases['raffles'])} raffles (seed {cases['seed']})", file=sys.stderr)
        return 1
    found = differences(cases)
    for line in found:
        print(line, file=sys.stderr)
    if found:
        return 1
    print(f"binding matches the reference on {len(cases['raffles'])} raffles", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
