import asyncio

import httpx2
import pytest

from glassbowl_measure import benchmark
from glassbowl_measure.api import MeasureError
from glassbowl_measure.benchmark import Benchmark, RoundTimes, compared, people, timings
from glassbowl_measure.report import Timing


def test_people_rows_have_the_private_columns_of_the_large_list_tests() -> None:
    rows = people(3)
    assert rows[0] == ["Name", "Email", "Phone", "Table"]
    assert rows[3] == ["Person 3", "person3@example.com", "+44 7700 000003", 3]


def test_timings_use_the_local_names() -> None:
    rounds = RoundTimes(draw=[2.0, 0.5, 0.7, 0.3], reveal_wait=[11.0, 12.0], round_read=[0.4])
    named = timings({"import Excel": 3.0}, rounds)
    assert named == {
        "import Excel": 3.0,
        "draw: first": 2.0,
        "draw: median of the rest": 0.5,
        "draw: slowest of the rest": 0.7,
        "round read: first": 0.4,
        "beacon wait: median": 11.5,
    }


def test_compared_lines_up_steps_from_both_runs() -> None:
    rows = compared({"freeze": 1.5}, {"freeze": 0.25, "import CSV": 2.0})
    assert rows == [Timing("freeze", 1.5, 0.25), Timing("import CSV", None, 2.0)]


def _bench(statuses: list[str]) -> Benchmark:
    """A benchmark whose round reads answer with ``statuses`` one after another (the last
    repeats), the batch being the round's first."""
    reads = iter(statuses)
    last = statuses[-1]

    def handler(request: httpx2.Request) -> httpx2.Response:
        assert request.url.path == "/events/e/rounds/2"
        return httpx2.Response(200, json={"batches": [{"status": next(reads, last)}]})

    client = httpx2.AsyncClient(base_url="http://api", transport=httpx2.MockTransport(handler))
    return Benchmark(client, "e")


def test_wait_for_reveal_returns_the_read_that_first_saw_revealed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(benchmark, "REVEAL_POLL", 0.01)
    reveal = asyncio.run(_bench(["COMMITTED", "COMMITTED", "REVEALED"]).wait_for_reveal(2, 1))
    assert reveal.waited >= 0.02
    assert reveal.read < reveal.waited


def test_wait_for_reveal_fails_on_a_voided_batch() -> None:
    with pytest.raises(MeasureError, match="batch 1 was voided"):
        asyncio.run(_bench(["COMMITTED", "VOIDED"]).wait_for_reveal(2, 1))


def test_wait_for_reveal_gives_up_after_the_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(benchmark, "REVEAL_POLL", 0.01)
    monkeypatch.setattr(benchmark, "REVEAL_TIMEOUT", 0.05)
    with pytest.raises(MeasureError, match="wasn't revealed within"):
        asyncio.run(_bench(["COMMITTED"]).wait_for_reveal(2, 1))


def test_round_of_batches_uses_the_number_the_api_gave() -> None:
    seen: list[tuple[str, str]] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append((request.method, request.url.path))
        if request.url.path.endswith("/rounds"):
            return httpx2.Response(201, json={"number": 2})
        if request.url.path.endswith("/batches"):
            return httpx2.Response(201, json={})
        return httpx2.Response(200, json={"batches": [{"status": "REVEALED"}]})

    client = httpx2.AsyncClient(base_url="http://api", transport=httpx2.MockTransport(handler))
    times = asyncio.run(Benchmark(client, "e").round_of_batches(1))
    assert ("POST", "/events/e/rounds/2/batches") in seen
    assert ("GET", "/events/e/rounds/2") in seen
    assert len(times.round_read) == 1
