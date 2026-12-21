"""Latency statistics for the load test: pure functions over recorded samples."""

import math
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field

OK_STATUSES = frozenset({"200", "304"})
"""What a phone polling the version endpoint expects: the version, or "unchanged"."""

ALL = 100
"""The top percentile."""


@dataclass(frozen=True)
class Sample:
    minute: int
    """Whole minutes since the test started, when the request was sent."""
    status: str
    """The HTTP status code, or the exception's name when there was no answer."""
    ms: float
    """How long the request took, in milliseconds."""


@dataclass(frozen=True)
class Summary:
    requests: int
    statuses: Counter[str] = field(default_factory=Counter)
    p50: float = 0.0
    p95: float = 0.0
    p99: float = 0.0
    max: float = 0.0

    @property
    def errors(self) -> int:
        return sum(n for status, n in self.statuses.items() if status not in OK_STATUSES)

    @property
    def error_statuses(self) -> dict[str, int]:
        return {s: n for s, n in sorted(self.statuses.items()) if s not in OK_STATUSES}


def percentile(ordered: Sequence[float], q: float) -> float:
    """The nearest-rank ``q``th percentile (0 < q <= 100) of ``ordered``, sorted ascending; 0 for
    no values. Nearest-rank always returns a value that was measured."""
    if not 0 < q <= ALL:
        raise ValueError(f"a percentile is over 0 and at most 100, not {q}")
    if not ordered:
        return 0.0
    rank = math.ceil(q / ALL * len(ordered))
    return ordered[rank - 1]


def summarise(samples: Iterable[Sample]) -> Summary:
    samples = list(samples)
    ordered = sorted(s.ms for s in samples)
    return Summary(
        requests=len(samples),
        statuses=Counter(s.status for s in samples),
        p50=percentile(ordered, 50),
        p95=percentile(ordered, 95),
        p99=percentile(ordered, 99),
        max=ordered[-1] if ordered else 0.0,
    )


def by_minute(samples: Iterable[Sample]) -> dict[int, Summary]:
    """A summary for each minute that has samples, in order."""
    minutes: dict[int, list[Sample]] = {}
    for sample in samples:
        minutes.setdefault(sample.minute, []).append(sample)
    return {minute: summarise(minutes[minute]) for minute in sorted(minutes)}
