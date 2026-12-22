import asyncio
import hashlib
import uuid
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any

import pytest

from glassbowl_draw.canonical import CanonicalValue
from glassbowl_draw.merkle import private_columns_hash
from glassbowl_draw.raffle import Entry, replay_json
from glassbowl_measure import replay
from glassbowl_measure.api import MeasureError
from glassbowl_measure.replay import EventCheck, check_event, report, require_read_only
from glassbowl_server.audit.chain import GENESIS_HASH, AuditRecord, chain_hash, record_body

EVENT_ID = uuid.UUID("12345678-0000-4000-8000-000000000000")
AT = datetime(2026, 12, 19, 10, 0, tzinfo=UTC)
ROWS = [(f"GB-{i:04d}", private_columns_hash({"name": f"P{i}"})) for i in range(20)]
COMMIT: dict[str, CanonicalValue] = {
    "type": "commit",
    "round": 1,
    "batch": 1,
    "batchSize": 3,
    "alternates": 2,
    "priorWinners": "EXCLUDE",
    "beaconRound": 100,
}
REVEAL: dict[str, CanonicalValue] = {
    "type": "reveal",
    "round": 1,
    "batch": 1,
    "beaconRandomness": hashlib.sha256(b"beacon").hexdigest(),
}


def chain(payloads: list[tuple[str, dict[str, CanonicalValue]]]) -> list[AuditRecord]:
    records: list[AuditRecord] = []
    prev = GENESIS_HASH
    for seq, (type_, payload) in enumerate(payloads, start=1):
        hash_ = chain_hash(prev, record_body(EVENT_ID, seq, type_, AT, payload))
        records.append(AuditRecord(EVENT_ID, seq, type_, AT, payload, prev, hash_))
        prev = hash_
    return records


def logged_commitment_hash() -> str:
    entries = [Entry(public_id, private_hash=hash_) for public_id, hash_ in ROWS]
    return replay_json(str(EVENT_ID), entries, [COMMIT])[0].commitment_hash.hex()


def draw_log(commitment_hash: str) -> list[AuditRecord]:
    return chain(
        [
            ("list.frozen", {"entries": len(ROWS)}),
            ("draw.commit", {"event": COMMIT, "commitmentHash": commitment_hash}),
            ("draw.reveal", {"event": REVEAL}),
        ]
    )


def run(records: list[AuditRecord]) -> EventCheck:
    events: list[dict[str, Any]] = [
        dict(r.payload["event"])  # type: ignore[arg-type]
        for r in records
        if r.type.startswith("draw.")
    ]
    return check_event(EVENT_ID, ROWS, records, events)


def test_a_sound_event_is_identical_everywhere() -> None:
    check = run(draw_log(logged_commitment_hash()))
    assert check == EventCheck(EVENT_ID, 20, 2, 1, chain=True, logged_hashes=True)
    assert check.identical


def test_a_logged_hash_that_differs_is_reported() -> None:
    check = run(draw_log("00" * 32))
    assert check.chain
    assert not check.logged_hashes
    assert not check.identical


def test_a_draw_log_the_engine_refuses_is_reported() -> None:
    records = draw_log(logged_commitment_hash())
    check = check_event(EVENT_ID, ROWS, records, [{"type": "bogus"}])
    assert check.chain
    assert check.batches == 0
    assert not check.logged_hashes


def test_a_broken_chain_is_reported() -> None:
    records = draw_log(logged_commitment_hash())
    records[0] = replace(records[0], payload={"entries": 21})
    check = run(records)
    assert not check.chain
    assert check.logged_hashes


def test_the_report_is_a_table_with_totals_and_short_ids() -> None:
    sound = run(draw_log(logged_commitment_hash()))
    different = replace(sound, logged_hashes=False)
    text = report([sound, different])

    lines = text.splitlines()
    assert lines[0].startswith("| # | event | entries | draw events | batches | chain |")
    assert lines[2] == "| 1 | `12345678` | 20 | 2 | 1 | identical | identical |"
    assert lines[3].endswith("| identical | **different** |")
    assert str(EVENT_ID) not in text
    assert lines[-1] == "2 frozen events, 40 entries, 4 draw events, 2 batches: **1 different**."
    assert report([sound]).endswith("all identical.")


class FakeSession:
    """A session whose transaction becomes read-only when asked, unless ``honours`` is off."""

    def __init__(self, *, honours: bool) -> None:
        self.honours = honours
        self.read_only = "off"
        self.statements: list[str] = []

    async def execute(self, statement: Any) -> None:
        self.statements.append(str(statement))
        if self.honours and str(statement) == "SET TRANSACTION READ ONLY":
            self.read_only = "on"

    async def scalar(self, statement: Any) -> str:
        self.statements.append(str(statement))
        assert str(statement) == "SHOW transaction_read_only"
        return self.read_only


def test_the_transaction_is_made_read_only_first() -> None:
    session = FakeSession(honours=True)
    asyncio.run(require_read_only(session))
    assert session.statements == ["SET TRANSACTION READ ONLY", "SHOW transaction_read_only"]


def test_a_session_that_stays_writable_is_refused() -> None:
    with pytest.raises(MeasureError, match="read-only"):
        asyncio.run(require_read_only(FakeSession(honours=False)))


def test_the_url_comes_only_from_the_environment(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv(replay.READONLY_URL_VARIABLE, raising=False)
    assert replay.main([]) == 1
    assert replay.READONLY_URL_VARIABLE in capsys.readouterr().err
    with pytest.raises(SystemExit):
        replay.main(["postgresql://someone@host/db"])


def test_any_difference_exits_1(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    sound = run(draw_log(logged_commitment_hash()))
    monkeypatch.setenv(replay.READONLY_URL_VARIABLE, "postgresql://reader@localhost/glassbowl")

    async def checks(url: str, results: list[EventCheck]) -> list[EventCheck]:
        assert url.startswith("postgresql+asyncpg://")
        return results

    monkeypatch.setattr(replay, "check_all", lambda url: checks(url, [sound]))
    assert replay.main([]) == 0
    monkeypatch.setattr(
        replay, "check_all", lambda url: checks(url, [sound, replace(sound, logged_hashes=False)])
    )
    assert replay.main([]) == 1
    assert "**1 different**" in capsys.readouterr().out
