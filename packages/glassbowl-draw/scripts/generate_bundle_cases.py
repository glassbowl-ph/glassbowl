"""Regenerate ``vectors/bundles/``: bundles to check and the verdict each must get, the same from
the Rust core's verifier, the audit page's Verify button and ``glassbowl-verify``.

Run with ``just vectors``. Every case starts from ``real.json``, a real event drawn against drand
quicknet, and changes it the way a forger might, or as the server later does without touching a
draw. ``drand`` says how drand's relays answer:

- ``up``: with drand's genuine beacons (the ones in ``real.json``);
- ``down``: not at all;
- ``forged``: with genuine randomness under a signature that isn't drand's;
- ``wrong-round``: with a genuine beacon for another round;
- ``first-only``: only for the first round revealed;
- ``not-first``: for every round but the first revealed;
- ``truncated``: the first relay cuts its answer short, the others answer in full.
"""

import copy
import hashlib
import json
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from glassbowl_draw.canonical import canonical_json
from glassbowl_draw.merkle import entry_leaf_from_hash, leaf_hash
from glassbowl_draw.raffle import Entry, replay_json

BUNDLES = Path(__file__).resolve().parents[3] / "vectors" / "bundles"
OTHER_EVENT = "6b0d5f7e-0000-4000-8000-000000000000"

type Bundle = dict[str, Any]


def real() -> Bundle:
    bundle: Bundle = json.loads((BUNDLES / "real.json").read_text("utf-8"))
    return bundle


def draws(bundle: Bundle) -> list[dict[str, Any]]:
    return [r for r in bundle["audit"] if r["type"].startswith("draw.")]


def flip(hex_: str) -> str:
    """``hex_`` with its last bit flipped."""
    return hex_[:-1] + format(int(hex_[-1], 16) ^ 1, "x")


def rechain(bundle: Bundle) -> None:
    """Re-hash the audit chain after a change, as a forger would."""
    previous = "0" * 64
    for record in bundle["audit"]:
        record["prevHash"] = previous
        body = {
            "eventId": bundle["event"],
            "seq": record["seq"],
            "type": record["type"],
            "at": record["at"],
            "payload": record["payload"],
        }
        record["hash"] = hashlib.sha256(bytes.fromhex(previous) + canonical_json(body)).hexdigest()
        previous = record["hash"]


def entry_altered() -> Bundle:
    bundle = real()
    bundle["entries"]["list"][4]["privateHash"] = "f" * 64
    return bundle


def entry_rehashed() -> Bundle:
    bundle = entry_altered()
    entry = bundle["entries"]["list"][4]
    entry["leafHash"] = leaf_hash(entry_leaf_from_hash(entry["id"], entry["privateHash"])).hex()
    return bundle


def audit_record_altered() -> Bundle:
    bundle = real()
    redraw = next(r for r in draws(bundle) if r["type"] == "draw.redraw")
    redraw["payload"]["event"]["reason"] = "left early"
    return bundle


def draw_log_altered() -> Bundle:
    bundle = real()
    bundle["draws"][0]["batchSize"] = 4
    return bundle


def redraw_rewritten() -> Bundle:
    """A different winner of the same batch redrawn, in both logs, with the chain fixed up."""
    bundle = real()
    logged = draws(bundle)
    redraw = next(r for r in logged if r["type"] == "draw.redraw")
    batch = bundle["batches"][1]
    other = next(i for i in batch["winners"] if i != batch["replacements"][0]["replacedBy"])
    redraw["payload"]["event"]["entryId"] = other
    bundle["draws"][logged.index(redraw)]["entryId"] = other
    rechain(bundle)
    return bundle


def beacon_forged() -> Bundle:
    """Another random number, made consistent everywhere else: only drand can tell."""
    bundle = real()
    logged = draws(bundle)
    reveal = [r for r in logged if r["type"] == "draw.reveal"][-1]
    forged = "ab" * 32
    reveal["payload"]["event"]["beaconRandomness"] = forged
    bundle["draws"][logged.index(reveal)]["beaconRandomness"] = forged
    rechain(bundle)
    entries = [Entry(e["id"], private_hash=e["privateHash"]) for e in bundle["entries"]["list"]]
    replayed = replay_json(bundle["raffleId"], entries, bundle["draws"])
    for published, batch in zip(bundle["batches"], replayed, strict=True):
        published["winners"] = batch.winners
        published["replacements"] = batch.to_json()["replacements"]
    bundle["batches"][-1]["beacon"]["randomness"] = forged  # the batch revealed with it
    return bundle


def signature_forged() -> Bundle:
    bundle = real()
    beacon = bundle["batches"][0]["beacon"]
    beacon["signature"] = flip(beacon["signature"])
    return bundle


def other_format() -> Bundle:
    return {**real(), "format": "something-else/v9"}


def ending_at_commit() -> Bundle:
    """The bundle as it stood when its last batch was locked in but not yet revealed."""
    bundle = real()
    commit = [r for r in draws(bundle) if r["type"] == "draw.commit"][-1]
    bundle["audit"] = [r for r in bundle["audit"] if r["seq"] <= commit["seq"]]
    bundle["upto"] = commit["seq"]
    bundle["draws"] = [r["payload"]["event"] for r in draws(bundle)]
    bundle["batches"][3] |= {
        "status": "COMMITTED",
        "winners": [],
        "replacements": [],
        "voidReason": None,
        "beacon": None,
    }
    return bundle


def extra_batch() -> Bundle:
    bundle = real()
    bundle["batches"].append(copy.deepcopy(bundle["batches"][0]))
    return bundle


def missing_batch() -> Bundle:
    bundle = real()
    bundle["batches"].pop()
    return bundle


def batch_relabelled() -> Bundle:
    bundle = real()
    bundle["batches"][1]["round"] = 999
    return bundle


def batch_numbers_swapped() -> Bundle:
    bundle = real()
    first, second = bundle["batches"][0], bundle["batches"][1]
    for key in ("round", "batch"):
        first[key], second[key] = second[key], first[key]
    return bundle


def audit_cut_short() -> Bundle:
    bundle = real()
    bundle["audit"].pop()
    return bundle


def frozen_twice() -> Bundle:
    bundle = real()
    frozen = next(r for r in bundle["audit"] if r["type"] == "entries.frozen")
    bundle["audit"].append({**copy.deepcopy(frozen), "seq": bundle["upto"] + 1})
    bundle["upto"] += 1
    rechain(bundle)
    return bundle


def private_deleted() -> Bundle:
    """The owner deleted the private columns after the last draw, as the server logs it. Not a
    forgery: verifiers read only ``entries.frozen`` and ``draw.*`` records, and must still pass."""
    bundle = real()
    created = next(r for r in bundle["audit"] if r["type"] == "event.created")
    frozen = next(r for r in bundle["audit"] if r["type"] == "entries.frozen")
    at = datetime.fromisoformat(bundle["audit"][-1]["at"]) + timedelta(minutes=10)
    bundle["upto"] += 1
    bundle["audit"].append(
        {
            "at": at.strftime("%Y-%m-%dT%H:%M:%S.%fZ"),  # as the server writes it
            "payload": {
                "by": created["payload"]["owner"],
                "count": frozen["payload"]["count"],
                "reason": "owner",
            },
            "seq": bundle["upto"],
            "type": "entries.private_deleted",
        }
    )
    rechain(bundle)
    bundle["audit"][-1] = dict(sorted(bundle["audit"][-1].items()))  # keys sorted, as served
    return bundle


def committed_late() -> Bundle:
    bundle = real()
    commit = next(r for r in draws(bundle) if r["type"] == "draw.commit")
    at = datetime.fromisoformat(commit["at"]) + timedelta(hours=1)
    commit["at"] = at.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"  # as JavaScript writes it
    rechain(bundle)
    return bundle


def malformed() -> Bundle:
    return {**real(), "batches": None}


def void_reason_missing() -> Bundle:
    bundle = real()
    del bundle["batches"][0]["voidReason"]
    return bundle


def beacon_junk() -> Bundle:
    bundle = real()
    bundle["batches"][0]["beacon"] = False
    return bundle


def entries_missing() -> Bundle:
    bundle = real()
    del bundle["entries"]
    return bundle


def number_as_boolean() -> Bundle:
    """The first commit's batch number 1 written as ``true``, in both logs, chain re-hashed: a
    verifier must not take ``true`` for 1."""
    bundle = real()
    logged = draws(bundle)
    commit = next(r for r in logged if r["type"] == "draw.commit")
    commit["payload"]["event"]["batch"] = True
    bundle["draws"][logged.index(commit)]["batch"] = True
    rechain(bundle)
    return bundle


def count_as_text() -> Bundle:
    """The frozen entry count written as text, chain re-hashed."""
    bundle = real()
    frozen = next(r for r in bundle["audit"] if r["type"] == "entries.frozen")
    frozen["payload"]["count"] = str(frozen["payload"]["count"])
    rechain(bundle)
    return bundle


def time_without_zone() -> Bundle:
    bundle = real()
    record = bundle["audit"][0]
    record["at"] = record["at"].removesuffix("Z")
    rechain(bundle)
    return bundle


def time_impossible() -> Bundle:
    bundle = real()
    bundle["audit"][0]["at"] = "2027-02-30T25:61:00.000Z"
    rechain(bundle)
    return bundle


def number_too_large() -> Bundle:
    """A published batch number past 2^53 - 1: no verifier can read it exactly, so it's
    malformed, not taken for a nearby number."""
    bundle = real()
    bundle["batches"][0]["round"] = 2**53 + 1
    return bundle


def beacon_copy_missing() -> Bundle:
    """A revealed batch published without its copy of drand's beacon."""
    bundle = real()
    bundle["batches"][1]["beacon"] = None
    return bundle


def case(  # noqa: PLR0913 - one field per column of the cases table
    name: str,
    bundle: str,
    *,
    drand: str = "up",
    ok: bool,
    inconclusive: bool = False,
    beacons: str | None = None,
    at: int | None = None,
    code: str | None = None,
    event: str | None = None,
    describe: str,
) -> dict[str, Any]:
    entry: dict[str, Any] = {
        "name": name,
        "description": describe,
        "bundle": bundle,
        "drand": drand,
        "ok": ok,
        "inconclusive": inconclusive,
        "at": at,
    }
    if code is not None:
        entry["code"] = code
    if beacons is not None:
        entry["beacons"] = beacons
    if event is not None:
        entry["event"] = event
    return entry


def main() -> None:
    tampered = {
        "entry-altered": entry_altered,
        "entry-rehashed": entry_rehashed,
        "audit-record-altered": audit_record_altered,
        "draw-log-altered": draw_log_altered,
        "redraw-rewritten": redraw_rewritten,
        "beacon-forged": beacon_forged,
        "signature-forged": signature_forged,
        "other-format": other_format,
        "ending-at-commit": ending_at_commit,
        "extra-batch": extra_batch,
        "missing-batch": missing_batch,
        "audit-cut-short": audit_cut_short,
        "frozen-twice": frozen_twice,
        "private-deleted": private_deleted,
        "committed-late": committed_late,
        "malformed": malformed,
        "void-reason-missing": void_reason_missing,
        "beacon-junk": beacon_junk,
        "entries-missing": entries_missing,
        "number-as-boolean": number_as_boolean,
        "count-as-text": count_as_text,
        "time-without-zone": time_without_zone,
        "time-impossible": time_impossible,
        "beacon-copy-missing": beacon_copy_missing,
        "number-too-large": number_too_large,
        "batch-relabelled": batch_relabelled,
        "batch-numbers-swapped": batch_numbers_swapped,
    }
    for name, make in tampered.items():
        text = json.dumps(make(), ensure_ascii=False, separators=(",", ":"))  # as served
        (BUNDLES / f"{name}.json").write_text(text, "utf-8")

    cases = [
        case(
            "real",
            "real.json",
            ok=True,
            beacons="drand",
            describe="A real event's bundle, every random number confirmed by drand.",
        ),
        case(
            "real, drand down",
            "real.json",
            drand="down",
            ok=True,
            beacons="bundle",
            describe="With drand out of reach, the bundle's signed copies are checked instead.",
        ),
        case(
            "real, relays forging",
            "real.json",
            drand="forged",
            ok=True,
            beacons="bundle",
            describe="A relay can withhold a beacon but not forge one.",
        ),
        case(
            "real, relay serving another round",
            "real.json",
            drand="wrong-round",
            ok=True,
            beacons="bundle",
            describe="A beacon for another round is not believed.",
        ),
        case(
            "real, drand answering once",
            "real.json",
            drand="first-only",
            ok=True,
            beacons="mixed",
            describe="Some random numbers from drand, the rest from the bundle.",
        ),
        case(
            "real, for another event",
            "real.json",
            ok=False,
            code="WRONG_EVENT",
            event=OTHER_EVENT,
            describe="A sound bundle for an event other than the one named is refused.",
        ),
        case(
            "entry altered",
            "entry-altered.json",
            ok=False,
            code="ENTRY_ALTERED",
            describe="One entry's private hash changed: its leaf no longer matches.",
        ),
        case(
            "entry rehashed",
            "entry-rehashed.json",
            ok=False,
            code="POOL_ROOT_MISMATCH",
            describe="One entry changed with its leaf recomputed: the root no longer matches.",
        ),
        case(
            "audit record altered",
            "audit-record-altered.json",
            ok=False,
            code="AUDIT_RECORD_ALTERED",
            describe="A redraw's reason changed in the audit log alone: the chain breaks.",
        ),
        case(
            "draw log altered",
            "draw-log-altered.json",
            ok=False,
            code="DRAW_LOG_ALTERED",
            describe="A commit changed in the draw log alone: it disagrees with the audit log.",
        ),
        case(
            "redraw rewritten",
            "redraw-rewritten.json",
            ok=False,
            code="WINNERS_MISMATCH",
            at=1,
            describe="Another winner redrawn in both logs, chain re-hashed: the replay differs.",
        ),
        case(
            "beacon forged",
            "beacon-forged.json",
            ok=False,
            code="RANDOMNESS_MISMATCH",
            at=3,
            describe="Another random number, consistent everywhere: it isn't drand's.",
        ),
        case(
            "signature forged, drand down",
            "signature-forged.json",
            drand="down",
            ok=False,
            code="BEACON_UNCONFIRMED",
            at=0,
            describe="A bundle signature that isn't drand's, and drand can't be asked.",
        ),
        case(
            "signature forged, drand up",
            "signature-forged.json",
            ok=False,
            code="BEACON_SIGNATURE_NOT_DRANDS",
            at=0,
            describe="The bundle's copy of a signature must be drand's even when drand answers.",
        ),
        case(
            "another format",
            "other-format.json",
            ok=False,
            code="UNKNOWN_FORMAT",
            describe="A bundle in another format isn't guessed at.",
        ),
        case(
            "ending at a commit",
            "ending-at-commit.json",
            ok=True,
            beacons="drand",
            describe="Taken during the event, its last batch locked in but not yet drawn.",
        ),
        case(
            "extra batch",
            "extra-batch.json",
            ok=False,
            code="BATCH_COUNT_MISMATCH",
            describe="More published batches than the draw log makes.",
        ),
        case(
            "missing batch",
            "missing-batch.json",
            ok=False,
            code="BATCH_COUNT_MISMATCH",
            describe="Fewer published batches than the draw log makes.",
        ),
        case(
            "audit cut short",
            "audit-cut-short.json",
            ok=False,
            code="AUDIT_UPTO_MISMATCH",
            describe="The audit log stops before the record the bundle claims.",
        ),
        case(
            "frozen twice",
            "frozen-twice.json",
            ok=False,
            code="ENTRIES_FROZEN_TWICE",
            describe="The entry list locked in twice.",
        ),
        case(
            "committed late",
            "committed-late.json",
            ok=False,
            code="COMMITTED_LATE",
            at=0,
            describe="A batch locked in after its random number was already out.",
        ),
        case(
            "malformed",
            "malformed.json",
            ok=False,
            code="MALFORMED",
            describe="A bundle missing its batches: malformed, not inconclusive.",
        ),
        case(
            "real, first relay cut short",
            "real.json",
            drand="truncated",
            ok=True,
            beacons="drand",
            describe="An answer cut short is passed over for the next relay's.",
        ),
        case(
            "void reason missing",
            "void-reason-missing.json",
            ok=False,
            code="MALFORMED",
            describe="A batch without its voidReason: malformed.",
        ),
        case(
            "beacon not an object",
            "beacon-junk.json",
            ok=False,
            code="MALFORMED",
            describe="A batch whose beacon copy is neither a beacon nor null: malformed.",
        ),
        case(
            "entries missing",
            "entries-missing.json",
            ok=False,
            code="MALFORMED",
            describe="A bundle without its entry list: malformed.",
        ),
        case(
            "number as boolean",
            "number-as-boolean.json",
            ok=False,
            code="DRAW_RULES_BROKEN",
            describe="true where a batch number belongs, consistent everywhere: it breaks the draw"
            " rules.",
        ),
        case(
            "count as text",
            "count-as-text.json",
            ok=False,
            code="ENTRIES_NOT_AS_FROZEN",
            describe="The frozen entry count as text, chain re-hashed: it doesn't match.",
        ),
        case(
            "time without zone",
            "time-without-zone.json",
            ok=False,
            code="MALFORMED",
            describe="An audit time with no zone, chain re-hashed: malformed.",
        ),
        case(
            "impossible time",
            "time-impossible.json",
            ok=False,
            code="MALFORMED",
            describe="An audit time that can't be (30 February, 25:61), re-hashed: malformed.",
        ),
        case(
            "beacon copy missing",
            "beacon-copy-missing.json",
            ok=False,
            code="RANDOMNESS_MISMATCH",
            at=1,
            describe="A revealed batch published without its copy of drand's beacon.",
        ),
        case(
            "real, drand skipping the first",
            "real.json",
            drand="not-first",
            ok=True,
            beacons="mixed",
            describe="The first round from the bundle; drand asked for the rest of the group.",
        ),
        case(
            "number too large",
            "number-too-large.json",
            ok=False,
            code="MALFORMED",
            describe="A batch's round past 2^53 - 1, which no verifier reads exactly: malformed.",
        ),
        case(
            "batch relabelled",
            "batch-relabelled.json",
            ok=False,
            code="BATCH_NUMBER_MISMATCH",
            at=1,
            describe="A batch's own round number changed to 999, its commitment left alone.",
        ),
        case(
            "batch numbers swapped",
            "batch-numbers-swapped.json",
            ok=False,
            code="BATCH_NUMBER_MISMATCH",
            at=0,
            describe="Two batches' round and batch numbers swapped, their commitments left alone.",
        ),
        case(
            "real, private columns deleted",
            "private-deleted.json",
            ok=True,
            beacons="drand",
            describe="The owner deleted the private columns after the draws: still checks.",
        ),
    ]
    document = {
        "description": (
            "Audit bundles (glassbowl-bundle/v1) and the verdict each must get from every"
            " verifier. drand: how drand's relays answer (see the generator's docstring)."
            " at: the index of the batch the first difference is in, if it's in one. code: the"
            " verdict code of the first difference (docs/product/verification.md), asserted by the"
            " Rust core."
        ),
        "cases": cases,
    }
    (BUNDLES / "cases.json").write_text(json.dumps(document, indent=2) + "\n", "utf-8")


if __name__ == "__main__":
    main()
