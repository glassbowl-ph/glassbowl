"""Write ``crates/glassbowl-verify/tests/python-cli.json``: what this Python CLI prints, and the
exit code it gives, for each run the native ``glassbowl-verify`` must match (#108).

Run with ``just cli-parity``. Each run gives the CLI's arguments, its standard input (a file from
``vectors/bundles/``, optionally with a byte-order mark or one piece of text replaced), and how
drand's relays answer (the modes in ``generate_bundle_cases.py``). Standard output and the exit
code must match byte for byte; standard error exactly, or up to ``stderr_prefix`` where the rest is
a JSON parser's or the OS's own message.
"""

import contextlib
import io
import json
import os
import sys
from http.client import IncompleteRead
from pathlib import Path
from typing import Any

from glassbowl_draw.drand import RELAYS
from glassbowl_verify.cli import main
from glassbowl_verify.verify import Transport

ROOT = Path(__file__).resolve().parents[3]
BUNDLES = ROOT / "vectors" / "bundles"
OUT = ROOT / "crates" / "glassbowl-verify" / "tests" / "python-cli.json"
FORMAT = '"format":"glassbowl-bundle/v1"'
REAL_EVENT = "59d43d94-8a85-44f9-bca5-42fceb198174"

type Run = dict[str, Any]


def _beacons() -> dict[int, dict[str, Any]]:
    real = json.loads((BUNDLES / "real.json").read_text("utf-8"))
    return {b["beacon"]["round"]: b["beacon"] for b in real["batches"] if b["beacon"]}


def relays(mode: str) -> Transport:
    """drand's relays, answering as the mode says (as ``tests/test_verify.py`` simulates them)."""
    genuine = _beacons()
    first = min(genuine)

    def transport(url: str, timeout: float) -> bytes:
        round_ = int(url.rsplit("/", 1)[1])
        beacon = genuine.get(round_)
        if (
            mode == "down"
            or beacon is None
            or (mode == "first-only" and round_ != first)
            or (mode == "not-first" and round_ == first)
        ):
            raise OSError("unreachable")
        if mode == "truncated" and url.startswith(f"https://{RELAYS[0]}/"):
            raise IncompleteRead(json.dumps(beacon).encode()[:40])
        if mode == "forged":
            signature = beacon["signature"]
            beacon = beacon | {"signature": signature[:-1] + ("1" if signature[-1] == "0" else "0")}
        if mode == "wrong-round":
            beacon = next(b for r, b in genuine.items() if r != round_)
        return json.dumps(beacon).encode()

    return transport


def stdin_bytes(stdin: dict[str, Any]) -> bytes:
    data = (ROOT / stdin["file"]).read_bytes() if "file" in stdin else b""
    if "text" in stdin:
        data = stdin["text"].encode()
    if "replace" in stdin:
        old, new = stdin["replace"]
        assert data.count(old.encode()) == 1, old
        data = data.replace(old.encode(), new.encode())
    return (b"\xef\xbb\xbf" if stdin.get("bom") else b"") + data


def run(
    name: str, args: list[str], *, stdin: dict[str, Any] | None = None, drand: str = "up"
) -> Run:
    out, err = io.StringIO(), io.StringIO()
    saved = sys.stdin
    sys.stdin = io.TextIOWrapper(io.BytesIO(stdin_bytes(stdin) if stdin else b""))
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                code = main(args, transport=relays(drand), out=out)
            except SystemExit as exit_:
                code = int(exit_.code or 0)
    finally:
        sys.stdin = saved
    entry: Run = {"name": name, "args": args}
    if stdin:
        entry["stdin"] = stdin
    if drand != "up":
        entry["drand"] = drand
    entry |= {"stdout": out.getvalue(), "exit": code}
    stderr = err.getvalue()
    for marker in (" isn't a bundle: ", "Can't read "):
        if marker in stderr and not stderr.startswith("usage:"):
            cut = stderr.index(": ", stderr.index(marker) + len(marker) - 2) + 2
            entry["stderr_prefix"] = stderr[:cut]
            break
    else:
        entry["stderr"] = stderr
    return entry


def bundle_runs() -> list[Run]:
    cases = json.loads((BUNDLES / "cases.json").read_text("utf-8"))["cases"]
    runs = []
    for case in cases:
        event = ["--event", case["event"]] if "event" in case else []
        stdin = {"file": f"vectors/bundles/{case['bundle']}"}
        for extra in ([], ["--json"]):
            runs.append(
                run(
                    f"{case['name']} {' '.join(extra)}".strip(),
                    ["-", *event, *extra],
                    stdin=stdin,
                    drand=case["drand"],
                )
            )
    for path in sorted(BUNDLES.glob("*.json")):
        if path.name != "cases.json":
            runs.append(run(f"{path.name} offline", [f"vectors/bundles/{path.name}", "--offline"]))
    runs.append(run("real offline json", ["vectors/bundles/real.json", "--offline", "--json"]))
    return runs


def input_runs() -> list[Run]:
    real = {"file": "vectors/bundles/real.json"}
    formats = {
        "missing": '"formatless":1',
        "true": '"format":true',
        "number": '"format":12',
        "fraction": '"format":1.5',
        "exponent": '"format":1e20',
        "infinite": '"format":1e400',
        "list": '"format":[1,"a",null]',
        "escapes": '"format":"x\\u001b[2J\\u200b\\ue000\\u0378 \\u00b7"',
        "long": '"format":"' + "y" * 450 + '"',
    }
    runs = [
        run("byte-order mark", ["-", "--offline"], stdin=real | {"bom": True}),
        run("not an object", ["-", "--offline"], stdin={"text": "[1, 2]"}),
        run("not JSON", ["-", "--offline"], stdin={"text": "{nope"}),
        run(
            "event matches",
            ["-", "--offline", "--event", "59d43d94-8a85-44f9-bca5-42fceb198174"],
            stdin=real,
        ),
    ]
    runs += [
        run(f"format {name}", ["-", "--offline"], stdin=real | {"replace": [FORMAT, text]})
        for name, text in formats.items()
    ]
    runs += [
        run(
            "format escapes json",
            ["-", "--offline", "--json"],
            stdin=real | {"replace": [FORMAT, formats["escapes"]]},
        ),
    ]
    return runs


def file_and_usage_runs() -> list[Run]:
    usage = {
        "no arguments": [],
        "two bundles": ["a.json", "b.json"],
        "unknown option": ["--bogus", "x.json"],
        "event without a value": ["x.json", "--event"],
        "explicit value on a flag": ["--json=1", "x.json"],
        "help": ["-h"],
        "help anywhere": ["x.json", "--bogus", "--help"],
    }
    runs = [run(f"usage: {name}", args) for name, args in usage.items()]
    runs += [
        run("event with equals and a prefix", ["--ev=nope", "--off", "vectors/bundles/real.json"]),
        run("after --", ["--offline", "--", "vectors/bundles/real.json"]),
        run("missing file", ["vectors/bundles/no-such.json"]),
        run("a directory", ["vectors/bundles"]),
        run("not a bundle file", ["vectors/README.md", "--offline"]),
    ]
    return runs


def main_() -> None:
    os.environ["COLUMNS"] = "80"  # argparse wraps help to the terminal
    os.chdir(ROOT)
    runs = bundle_runs() + input_runs() + file_and_usage_runs()
    assert len({r["name"] for r in runs}) == len(runs)
    document = {
        "description": (
            "What the Python glassbowl-verify prints and exits with, for each run the native one"
            " must match. Written by packages/glassbowl-verify/scripts/generate_cli_parity.py"
            " (just cli-parity)."
        ),
        "runs": runs,
    }
    OUT.write_text(json.dumps(document, indent=1, ensure_ascii=False) + "\n", "utf-8")
    print(f"wrote {OUT.relative_to(ROOT)} ({len(runs)} runs)")


if __name__ == "__main__":
    main_()
