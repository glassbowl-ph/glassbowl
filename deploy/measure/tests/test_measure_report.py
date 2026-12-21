from glassbowl_measure.report import (
    PollRun,
    Timing,
    load_note,
    ms,
    poll_report,
    s_maxage,
    table,
    timings_report,
)
from glassbowl_measure.stats import Sample, by_minute, summarise


def test_table_right_aligns_from_the_second_column() -> None:
    assert table(["A", "B"], [["x", "1"]]) == "| A | B |\n| --- | ---: |\n| x | 1 |"


def test_ms_keeps_a_decimal_only_when_small() -> None:
    assert ms(3.25) == "3.2 ms"
    assert ms(1234.4) == "1,234 ms"


def test_poll_report_has_a_row_per_minute_and_a_total() -> None:
    samples = (
        [Sample(0, "304", 12.0)] * 60 + [Sample(1, "304", 15.0)] * 29 + [Sample(1, "502", 80.0)]
    )
    run = PollRun("http://localhost:8000", 20, 2.0, 1.5, 200)
    report = poll_report(run, by_minute(samples), summarise(samples))
    lines = report.splitlines()
    assert "20 phones polling the version endpoint every 2 s for 1.5 min" in lines[0]
    assert "| 1 | 60 | 1.0 | 0 | 12 ms | 12 ms | 12 ms | 12 ms |" in lines
    # The second minute ran for half a minute: 30 requests in 30 s.
    assert "| 2 | 30 | 1.0 | 1 (502: 1) | 15 ms | 15 ms | 80 ms | 80 ms |" in lines
    assert "| **All** | 90 | 1.0 | 1 (502: 1) | 12 ms | 15 ms | 80 ms | 80 ms |" in lines
    assert lines[-1] == "Statuses: 304: 89, 502: 1."


def test_load_note_compares_requested_with_achieved_load() -> None:
    run = PollRun("http://localhost:8000", 10, 2.0, 1.0, 200)  # 10 x 60 / 2 = 300 requests
    on_target = load_note(run, 298, 0)
    assert "300 requests requested" in on_target
    assert "298 sent (99%)" in on_target
    assert "lighter than asked" not in on_target

    short = load_note(run, 150, 40)
    assert "150 sent (50%); 40 ticks skipped" in short
    assert "lighter than asked" in short


def test_s_maxage_is_read_from_cache_control() -> None:
    assert s_maxage("public, s-maxage=1, max-age=0") == "1"
    assert s_maxage("S-MAXAGE=60") == "60"
    assert s_maxage("no-cache") is None
    assert s_maxage(None) is None


def test_timings_sit_next_to_another_run() -> None:
    rows = [Timing("freeze", 1.5, 0.25), Timing("import CSV", None, 2.0)]
    report = timings_report("Bench", rows, "local")
    assert "| freeze | 1.50 s | 0.25 s |" in report
    assert "| import CSV | n/a | 2.00 s |" in report
    assert "| freeze | 1.50 s |" in timings_report("Bench", rows[:1], None)
