import asyncio

import httpx2

from glassbowl_measure.poll import Recorder, Schedule, phone


def test_a_slow_api_makes_a_phone_skip_ticks_and_the_recorder_counts_them() -> None:
    async def slow(request: httpx2.Request) -> httpx2.Response:
        await asyncio.sleep(0.12)
        return httpx2.Response(304)

    async def go() -> Recorder:
        loop = asyncio.get_running_loop()
        started = loop.time()
        record = Recorder(started)
        schedule = Schedule("/version", 0.04, started + 0.5)
        async with httpx2.AsyncClient(
            base_url="http://api", transport=httpx2.MockTransport(slow)
        ) as client:
            await phone(client, schedule, started, asyncio.Semaphore(5), record)
        return record

    record = asyncio.run(go())
    # 0.5 s at 0.04 s is about 12 ticks; each request takes three intervals, so most are skipped.
    assert 2 <= len(record.samples) <= 6
    assert record.skipped >= 4
    assert {s.status for s in record.samples} == {"304"}
