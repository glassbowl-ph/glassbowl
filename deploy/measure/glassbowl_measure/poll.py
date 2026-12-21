"""Poll load test: simulated phones polling an event's public version endpoint, as the live
view does (``web/src/public/publicApi.ts``): ``If-None-Match`` with the last ETag, so a version
that hasn't changed answers 304. Prints a markdown table for the issue.

This is harsher than real phones. Each simulated phone polls at a fixed rate, with no backoff,
and never fetches the index or results when the version moves. A real phone
(``web/src/public/usePublicState.ts``) schedules its next poll with ``setTimeout`` after each
answer, and backs off from 2 s to 15 s on errors, so under strain real load eases off and this
tool's doesn't.

    just measure-poll --event <id> [--phones 500] [--interval 2] [--minutes 5]
"""

import argparse
import asyncio
import random
import sys
import uuid
from dataclasses import dataclass, field

import httpx2

from glassbowl_measure.api import DEFAULT_BASE_URL, MeasureError, public_client
from glassbowl_measure.report import PollRun, load_note, poll_report
from glassbowl_measure.stats import OK_STATUSES, Sample, by_minute, summarise

TIMEOUT = 10.0
"""Seconds before a request counts as a ``ReadTimeout`` (or another timeout) error."""
PROGRESS_EVERY = 15.0

RENDER_REMINDER = """\
For the same time window (the free instance, 0.15 CPU and 512 MB, has no Metrics graphs):
  - Render → the service → Logs: the highest "memory after …: container … (peak …)", against 512 MB.
  - Render → the service → Events: any restart, an out-of-memory one included.
  - Neon → Monitoring: the peak pooler client and Postgres connections.
Also note the client's own machine and network: a slow laptop or Wi-Fi shows up as latency."""


@dataclass
class Recorder:
    started: float
    samples: list[Sample] = field(default_factory=list)
    skipped: int = 0
    """Ticks dropped because the client was more than an interval behind, as a browser timer
    would drop them."""

    def add(self, sent: float, status: str, seconds: float) -> None:
        minute = int((sent - self.started) // 60)
        self.samples.append(Sample(minute, status, seconds * 1000))


@dataclass(frozen=True)
class Schedule:
    path: str
    interval: float
    ends: float


async def _poll_once(
    client: httpx2.AsyncClient, path: str, etag: str | None
) -> tuple[str, str | None]:
    """The status (or exception name), and the ETag to send next time."""
    headers = {"If-None-Match": etag} if etag else {}
    try:
        response = await client.get(path, headers=headers)
    except httpx2.HTTPError as error:
        return type(error).__name__, etag
    if response.status_code == httpx2.codes.OK:
        etag = response.headers.get("etag", etag)
    return str(response.status_code), etag


async def phone(
    client: httpx2.AsyncClient,
    schedule: Schedule,
    due: float,
    gate: asyncio.Semaphore,
    record: Recorder,
) -> None:
    """One phone: a request every ``schedule.interval`` seconds from ``due`` until
    ``schedule.ends``. A tick missed because the client fell behind is skipped, and counted."""
    loop = asyncio.get_running_loop()
    etag: str | None = None
    while due < schedule.ends:
        await asyncio.sleep(max(0.0, due - loop.time()))
        async with gate:
            sent = loop.time()
            status, etag = await _poll_once(client, schedule.path, etag)
            record.add(sent, status, loop.time() - sent)
        due += schedule.interval
        while due < loop.time():
            due += schedule.interval
            record.skipped += 1


async def progress(record: Recorder, ends: float) -> None:
    loop = asyncio.get_running_loop()
    while loop.time() < ends:
        await asyncio.sleep(PROGRESS_EVERY)
        done = len(record.samples)
        errors = sum(1 for s in record.samples if s.status not in OK_STATUSES)
        print(f"  … {done:,} requests, {errors:,} errors", file=sys.stderr)


async def preflight(client: httpx2.AsyncClient, path: str) -> None:
    try:
        response = await client.get(path)
    except httpx2.HTTPError as error:
        raise MeasureError(
            f"GET {path} failed ({type(error).__name__}): is the API awake (a sleeping Render "
            "instance takes about a minute), and is the base URL right?"
        ) from error
    if response.status_code != httpx2.codes.OK:
        raise MeasureError(
            f"GET {path} answered {response.status_code}: is the event ID right, and is the "
            "API awake (a sleeping Render instance takes about a minute)?"
        )


async def run(args: argparse.Namespace) -> str:
    path = f"/public/events/{args.event}/version"
    limits = httpx2.Limits(
        max_connections=args.concurrency, max_keepalive_connections=args.concurrency
    )
    async with public_client(args.base_url, timeout=TIMEOUT, limits=limits) as client:
        await preflight(client, path)
        loop = asyncio.get_running_loop()
        started = loop.time()
        schedule = Schedule(path, args.interval, started + args.minutes * 60)
        record = Recorder(started)
        gate = asyncio.Semaphore(args.concurrency)
        offsets = random.Random(args.seed)
        print(
            f"Polling {args.base_url}{path}: {args.phones:,} phones for {args.minutes:g} min …",
            file=sys.stderr,
        )
        reporter = asyncio.create_task(progress(record, schedule.ends))
        await asyncio.gather(
            *(
                phone(client, schedule, started + offsets.uniform(0, args.interval), gate, record)
                for _ in range(args.phones)
            )
        )
        reporter.cancel()
    poll_run = PollRun(args.base_url, args.phones, args.interval, args.minutes, args.concurrency)
    report = poll_report(poll_run, by_minute(record.samples), summarise(record.samples))
    report += "\n\n" + load_note(poll_run, len(record.samples), record.skipped)
    return report


def arguments(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="the API's base URL")
    parser.add_argument("--event", type=uuid.UUID, required=True, help="the event's ID")
    parser.add_argument("--phones", type=int, default=500, help="simulated phones (500)")
    parser.add_argument("--interval", type=float, default=2.0, help="seconds between polls (2)")
    parser.add_argument("--minutes", type=float, default=5.0, help="how long to run (5)")
    parser.add_argument(
        "--concurrency", type=int, default=200, help="most requests in flight at once (200)"
    )
    parser.add_argument("--seed", type=int, default=None, help="seed for the start offsets")
    args = parser.parse_args(argv)
    if args.phones < 1 or args.interval <= 0 or args.minutes <= 0 or args.concurrency < 1:
        parser.error("phones, interval, minutes and concurrency must be positive")
    return args


def main(argv: list[str] | None = None) -> int:
    args = arguments(argv)
    try:
        report = asyncio.run(run(args))
    except (MeasureError, httpx2.HTTPError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    print(report)
    print()
    print(RENDER_REMINDER)
    return 0


if __name__ == "__main__":
    sys.exit(main())
