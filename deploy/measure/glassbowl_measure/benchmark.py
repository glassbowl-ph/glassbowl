"""Remote benchmark: the large-list benchmark's steps (``server/tests/test_large_lists.py``)
against a running API over HTTP: an Excel import, the freeze, then a round of batches of 10,
each drawn, waited for until its drand beacon reveals it, and read back as the console does.

Signs in with the ``glassbowl_session`` cookie's value from ``GB_MEASURE_SESSION`` (never an
argument). It creates a real event, which counts against the account's plan: see
``docs/deployment.md``, "Measuring on the free tier".

    GB_MEASURE_SESSION=… just measure-benchmark [--entries 3000] [--batches 50]
"""

import argparse
import asyncio
import io
import json
import statistics
import sys
import time
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx2
from openpyxl import Workbook

from glassbowl_measure.api import (
    DEFAULT_BASE_URL,
    MeasureError,
    check,
    session_from_environment,
    signed_in_client,
)
from glassbowl_measure.report import Timing, timings_report

BATCH_SIZE = 10
REVEAL_POLL = 1.0
"""Seconds between reads of the round while a batch waits for its beacon."""
REVEAL_TIMEOUT = 120.0
"""Seconds a batch may wait for its beacon before the run gives up (drand publishes every 3 s;
the commitment picks a round about 10 s ahead)."""
PASS_POLL = 5.0


def people(count: int) -> list[list[object]]:
    """The benchmark's list: a header and ``count`` people with private columns, as in
    ``server/tests/test_large_lists.py``."""
    rows: list[list[object]] = [["Name", "Email", "Phone", "Table"]]
    rows += [
        [f"Person {n}", f"person{n}@example.com", f"+44 7700 {n:06d}", n % 40]
        for n in range(1, count + 1)
    ]
    return rows


def workbook(rows: list[list[object]], sheet: str = "People") -> bytes:
    book = Workbook()
    book.remove(book.active)  # type: ignore[arg-type]
    page = book.create_sheet(sheet)
    for row in rows:
        page.append(row)
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


@dataclass(frozen=True)
class Reveal:
    waited: float
    """Seconds from the draw's answer until a read of the round showed the batch REVEALED."""
    read: float
    """How long that read took: the console's round read, as ``_round_of_batches`` times it."""


@dataclass
class RoundTimes:
    draw: list[float] = field(default_factory=list)
    reveal_wait: list[float] = field(default_factory=list)
    round_read: list[float] = field(default_factory=list)


def timings(results: dict[str, float], rounds: RoundTimes) -> dict[str, float]:
    """The run's named timings, in the order and names the local benchmark prints, plus how long
    batches waited for their beacons (all drand, none of it the server's work)."""
    named = dict(results)
    for step, times in (("draw", rounds.draw), ("round read", rounds.round_read)):
        if times:
            named[f"{step}: first"] = times[0]
        if len(times) > 1:
            named[f"{step}: median of the rest"] = statistics.median(times[1:])
            named[f"{step}: slowest of the rest"] = max(times[1:])
    if rounds.reveal_wait:
        named["beacon wait: median"] = statistics.median(rounds.reveal_wait)
    return named


def compared(mine: dict[str, float], other: dict[str, float] | None) -> list[Timing]:
    steps = list(mine) + [s for s in (other or {}) if s not in mine]
    return [Timing(s, mine.get(s), (other or {}).get(s)) for s in steps]


async def timed[T](work: Callable[[], Awaitable[T]]) -> tuple[T, float]:
    started = time.perf_counter()
    result = await work()
    return result, time.perf_counter() - started


def say(message: str) -> None:
    print(f"  {message}", file=sys.stderr)


@dataclass(frozen=True)
class Workload:
    entries: int
    batches: int
    pass_wait: float
    """Minutes to wait for an Event Pass to be paid when the plan is too small."""


class Benchmark:
    def __init__(self, client: httpx2.AsyncClient, event_id: str) -> None:
        self.client = client
        self.event = f"/events/{event_id}"

    async def ensure_plan(self, entries: int, wait_minutes: float) -> None:
        """Make sure the event's plan allows ``entries``; if not, start an Event Pass checkout,
        print its link and wait for the payment webhook to change the plan."""
        event = check(await self.client.get(self.event), "GET event")
        if event["limits"]["entries"] >= entries:
            return
        checkout = check(await self.client.post(f"{self.event}/checkout"), "start checkout")
        print(
            f"The {event['plan']} plan allows {event['limits']['entries']:,} entries, not "
            f"{entries:,}. Pay for an Event Pass here (a test card if Polar is in sandbox), "
            f"and this run carries on once the plan changes:\n  {checkout['url']}",
            file=sys.stderr,
        )
        deadline = time.monotonic() + wait_minutes * 60
        while time.monotonic() < deadline:
            await asyncio.sleep(PASS_POLL)
            event = check(await self.client.get(self.event), "GET event")
            if event["limits"]["entries"] >= entries:
                return
        raise MeasureError(f"the plan still allows {event['limits']['entries']:,} entries")

    async def import_list(self, entries: int) -> float:
        data = workbook(people(entries))

        async def send() -> Any:
            response = await self.client.post(
                f"{self.event}/entries/import",
                files={"file": ("list.xlsx", data)},
                data={"label_column": "Name"},
            )
            return check(response, "import")

        summary, took = await timed(send)
        if summary["count"] != entries:
            raise MeasureError(f"imported {summary['count']:,} entries, not {entries:,}")
        return took

    async def freeze(self) -> float:
        async def send() -> Any:
            return check(await self.client.post(f"{self.event}/entries/freeze"), "freeze")

        return (await timed(send))[1]

    async def read_round(self, number: int) -> dict[str, Any]:
        response = check(await self.client.get(f"{self.event}/rounds/{number}"), "read the round")
        assert isinstance(response, dict)
        return response

    async def wait_for_reveal(self, number: int, batch: int) -> Reveal:
        """Read the round until ``batch`` shows REVEALED; the read that first sees it is the
        round read that gets timed."""
        started = time.perf_counter()
        while time.perf_counter() - started < REVEAL_TIMEOUT:
            round_state, read = await timed(lambda: self.read_round(number))
            status = round_state["batches"][batch - 1]["status"]
            if status == "REVEALED":
                return Reveal(time.perf_counter() - started, read)
            if status == "VOIDED":
                raise MeasureError(f"batch {batch} was voided (drand unavailable?)")
            await asyncio.sleep(REVEAL_POLL)
        raise MeasureError(f"batch {batch} wasn't revealed within {REVEAL_TIMEOUT:.0f} s")

    async def round_of_batches(self, batches: int) -> RoundTimes:
        body = {"prize": "Benchmark", "winners": BATCH_SIZE * batches, "batch_size": BATCH_SIZE}
        added = check(await self.client.post(f"{self.event}/rounds", json=body), "add the round")
        number = added["number"]
        times = RoundTimes()
        for batch in range(1, batches + 1):

            async def draw(batch: int = batch, number: int = number) -> Any:
                response = await self.client.post(
                    f"{self.event}/rounds/{number}/batches", json={"batch": batch}
                )
                return check(response, f"draw batch {batch}")

            times.draw.append((await timed(draw))[1])
            revealed = await self.wait_for_reveal(number, batch)
            times.reveal_wait.append(revealed.waited)
            times.round_read.append(revealed.read)
            say(f"batch {batch}/{batches} revealed")
        return times


async def create_event(client: httpx2.AsyncClient, name: str) -> str:
    event = check(await client.post("/events", json={"name": name}), "create the event")
    event_id = str(event["id"])
    print(f"Created event {event_id} ({name!r}).", file=sys.stderr)
    return event_id


async def run(args: argparse.Namespace, session: str) -> dict[str, float]:
    work = Workload(args.entries, args.batches, args.pass_wait)
    async with signed_in_client(args.base_url, session, timeout=300.0) as client:
        event_id = str(args.event) if args.event else await create_event(client, args.name)
        try:
            results = await measure(Benchmark(client, event_id), work)
        except (MeasureError, httpx2.HTTPError) as error:
            print(f"Event: {event_id}; rerun with --event {event_id}", file=sys.stderr)
            raise error
    print(f"Event: {event_id}", file=sys.stderr)
    return results


async def measure(bench: Benchmark, work: Workload) -> dict[str, float]:
    await bench.ensure_plan(work.entries, work.pass_wait)
    results = {}
    say(f"importing {work.entries:,} entries …")
    results["import Excel"] = await bench.import_list(work.entries)
    say("freezing …")
    results["freeze"] = await bench.freeze()
    say(f"drawing {work.batches} batches against the beacon …")
    rounds, took = await timed(lambda: bench.round_of_batches(work.batches))
    results[f"round of {work.batches} batches (with beacon waits)"] = took
    return timings(results, rounds)


def arguments(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="the API's base URL")
    parser.add_argument("--entries", type=int, default=3_000, help="entries to import (3,000)")
    parser.add_argument("--batches", type=int, default=50, help="batches of 10 to draw (50)")
    parser.add_argument(
        "--event", type=uuid.UUID, help="use this new, empty event instead of creating one"
    )
    parser.add_argument("--name", default="Free-tier benchmark", help="the new event's name")
    parser.add_argument(
        "--pass-wait", type=float, default=15.0, help="minutes to wait for an Event Pass (15)"
    )
    parser.add_argument("--save", type=Path, help="write the timings to this JSON file")
    parser.add_argument(
        "--compare", type=Path, help="a JSON file from an earlier run (--save) to show alongside"
    )
    args = parser.parse_args(argv)
    if args.entries < 1 or args.batches < 1 or args.batches * BATCH_SIZE > args.entries:
        parser.error("need at least one batch, and no more winners than entries")
    return args


def main(argv: list[str] | None = None) -> int:
    args = arguments(argv)
    try:
        session = session_from_environment()
        other = json.loads(args.compare.read_text()) if args.compare else None
        mine = asyncio.run(run(args, session))
    except (MeasureError, httpx2.HTTPError, OSError, ValueError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    if args.save:
        args.save.write_text(json.dumps(mine, indent=2) + "\n")
    title = f"Benchmark against `{args.base_url}`: {args.entries:,} entries, {args.batches} batches"
    label = f"`{args.compare.name}`" if args.compare else None
    print(timings_report(title, compared(mine, other), label))
    return 0


if __name__ == "__main__":
    sys.exit(main())
