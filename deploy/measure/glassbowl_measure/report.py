"""Markdown tables to paste into the issue: pure formatting, no I/O."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from glassbowl_measure.stats import Summary

DECIMAL_BELOW = 10
"""Milliseconds under which a latency is shown with a decimal place."""


def table(header: Sequence[str], rows: Sequence[Sequence[str]], *, right: int = 1) -> str:
    """A GitHub markdown table; every column from index ``right`` on is right-aligned."""
    align = ["---" if i < right else "---:" for i in range(len(header))]
    lines = [header, align, *rows]
    return "\n".join("| " + " | ".join(cells) + " |" for cells in lines)


def ms(value: float) -> str:
    return f"{value:,.0f} ms" if value >= DECIMAL_BELOW else f"{value:.1f} ms"


def seconds(value: float | None) -> str:
    return "n/a" if value is None else f"{value:.2f} s"


def _errors(summary: Summary) -> str:
    found = summary.error_statuses
    if not found:
        return "0"
    return f"{summary.errors:,} (" + ", ".join(f"{s}: {n:,}" for s, n in found.items()) + ")"


def _row(label: str, summary: Summary, minutes: float) -> list[str]:
    rate = summary.requests / (minutes * 60) if minutes > 0 else 0.0
    return [
        label,
        f"{summary.requests:,}",
        f"{rate:,.1f}",
        _errors(summary),
        ms(summary.p50),
        ms(summary.p95),
        ms(summary.p99),
        ms(summary.max),
    ]


@dataclass(frozen=True)
class PollRun:
    """What the load test was asked to do, for the table's heading."""

    base_url: str
    phones: int
    interval: float
    minutes: float
    concurrency: int


def poll_report(run: PollRun, per_minute: Mapping[int, Summary], overall: Summary) -> str:
    """The load test's results: one row per minute, then the whole run."""
    header = ["Minute", "Requests", "Req/s", "Errors", "p50", "p95", "p99", "Max"]
    rows = []
    for minute, summary in per_minute.items():
        # The last minute may be partial: its rate is over the part the test ran.
        length = min(1.0, run.minutes - minute) if run.minutes > minute else 1.0
        rows.append(_row(str(minute + 1), summary, length))
    rows.append(_row("**All**", overall, run.minutes))
    statuses = ", ".join(f"{s}: {n:,}" for s, n in sorted(overall.statuses.items()))
    return "\n".join(
        [
            f"**Poll load test** against `{run.base_url}`: {run.phones:,} phones polling the "
            f"version endpoint every {run.interval:g} s for {run.minutes:g} min "
            f"(at most {run.concurrency:,} requests in flight).",
            "",
            table(header, rows),
            "",
            f"Statuses: {statuses or 'none'}.",
        ]
    )


LOAD_SHORTFALL = 0.95
"""The fraction of the requested requests below which the load counts as lighter than asked."""


def load_note(run: PollRun, achieved: int, skipped: int) -> str:
    """Requested against achieved load, with a warning when the client didn't deliver it,
    whatever the cause (a slow client, a slow API, timeouts)."""
    requested = round(run.phones * run.minutes * 60 / run.interval)
    note = (
        f"Load: {requested:,} requests requested "
        f"({run.phones:,} phones x {run.minutes:g} min x 60 / {run.interval:g} s), "
        f"{achieved:,} sent ({achieved / requested:.0%}); {skipped:,} ticks skipped."
    )
    if achieved < requested * LOAD_SHORTFALL:
        note += (
            " **The load was lighter than asked**: slow answers held phones back, or this client "
            "couldn't keep up (raise `--concurrency`, or run from a faster machine). The latencies "
            "above are for the lighter load."
        )
    return note


@dataclass(frozen=True)
class CacheRow:
    what: str
    attempt: int
    status: int
    cf_cache_status: str | None
    age: str | None
    cache_control: str | None


def s_maxage(cache_control: str | None) -> str | None:
    """The ``s-maxage`` directive's value in a ``Cache-Control`` header, if it has one."""
    for directive in (cache_control or "").split(","):
        name, _, value = directive.strip().partition("=")
        if name.lower() == "s-maxage":
            return value.strip() or None
    return None


def cache_report(rows: Sequence[CacheRow]) -> str:
    header = ["Request", "Try", "Status", "cf-cache-status", "Age", "Cache-Control", "s-maxage"]
    cells = [
        [
            row.what,
            str(row.attempt),
            str(row.status),
            row.cf_cache_status or "(none)",
            row.age or "(none)",
            f"`{row.cache_control}`" if row.cache_control else "(none)",
            s_maxage(row.cache_control) or "(none)",
        ]
        for row in rows
    ]
    return table(header, cells, right=1)


@dataclass(frozen=True)
class Timing:
    step: str
    remote: float | None
    compare: float | None = None


def timings_report(title: str, timings: Sequence[Timing], compare_label: str | None) -> str:
    """The benchmark's timings, next to another run's (the local one) when there is one."""
    if compare_label is None:
        return f"**{title}**\n\n" + table(
            ["Step", "Took"], [[t.step, seconds(t.remote)] for t in timings]
        )
    rows = [[t.step, seconds(t.remote), seconds(t.compare)] for t in timings]
    return f"**{title}**\n\n" + table(["Step", "This run", compare_label], rows)
