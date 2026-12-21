from collections import Counter

import pytest

from glassbowl_measure.stats import Sample, by_minute, percentile, summarise


def test_percentile_is_nearest_rank() -> None:
    values = [float(n) for n in range(1, 101)]
    assert percentile(values, 50) == 50
    assert percentile(values, 95) == 95
    assert percentile(values, 99) == 99
    assert percentile(values, 100) == 100
    assert percentile([7.0], 99) == 7
    assert percentile([1.0, 2.0, 3.0], 50) == 2
    assert percentile([], 50) == 0


@pytest.mark.parametrize("q", [0, -1, 101])
def test_percentile_refuses_out_of_range(q: float) -> None:
    with pytest.raises(ValueError, match="percentile"):
        percentile([1.0], q)


def test_summary_counts_statuses_and_errors() -> None:
    samples = [Sample(0, "304", 10.0)] * 7 + [
        Sample(0, "200", 20.0),
        Sample(1, "503", 900.0),
        Sample(1, "ReadTimeout", 10_000.0),
    ]
    summary = summarise(samples)
    assert summary.requests == 10
    assert summary.statuses == Counter({"304": 7, "200": 1, "503": 1, "ReadTimeout": 1})
    assert summary.errors == 2
    assert summary.error_statuses == {"503": 1, "ReadTimeout": 1}
    assert (summary.p50, summary.p95, summary.max) == (10.0, 10_000.0, 10_000.0)


def test_an_empty_run_summarises_to_zeros() -> None:
    summary = summarise([])
    assert (summary.requests, summary.errors, summary.p99, summary.max) == (0, 0, 0, 0)


def test_by_minute_groups_in_order() -> None:
    samples = [Sample(2, "304", 3.0), Sample(0, "200", 1.0), Sample(2, "304", 5.0)]
    minutes = by_minute(samples)
    assert list(minutes) == [0, 2]
    assert minutes[2].requests == 2
    assert minutes[2].max == 5.0
