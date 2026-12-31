"""Shared steps for draw tests: an event frozen with the vector entries, rounds, draws, reveals."""

import csv
import io
import json
import time
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fakes import FakeBeacons, FakeClock
from fastapi.testclient import TestClient

from glassbowl_draw.drand import round_time
from glassbowl_server.db import create_engine, create_sessionmaker
from glassbowl_server.draws.resolver import Resolver
from glassbowl_server.repositories.audit import AuditRepository

VECTORS = json.loads((Path(__file__).parents[2] / "vectors" / "raffle.json").read_text())
CASE = next(c for c in VECTORS["cases"] if c["name"].startswith("two rounds, round 2 excludes"))


def vector_csv() -> bytes:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["id", "name"])
    for entry in VECTORS["entries"]:
        writer.writerow([entry["id"], entry["private"]["name"]])
    return out.getvalue().encode()


def imported_event(client: TestClient, event_id: str | None = None) -> str:
    """``event_id`` with the vector entries imported, not frozen; a new event without one."""
    if event_id is None:
        event_id = client.post("/events", json={"name": "Spring fair"}).json()["id"]
    response = client.post(
        f"/events/{event_id}/entries/import",
        files={"file": ("list.csv", vector_csv())},
        data={"id_column": "id", "label_column": "name"},
    )
    assert response.status_code == 200, response.text
    return event_id


def frozen_event(client: TestClient, event_id: str | None = None) -> str:
    """``event_id`` frozen with the vector entries; a new event without one."""
    event_id = imported_event(client, event_id)
    assert client.post(f"/events/{event_id}/entries/freeze").status_code == 200
    return event_id


def add_round(client: TestClient, event_id: str, **settings: Any) -> dict[str, Any]:
    body = {"prize": "Hamper", "winners": 2, "batch_size": 2} | settings
    response = client.post(f"/events/{event_id}/rounds", json=body)
    assert response.status_code == 201, response.text
    round_: dict[str, Any] = response.json()
    return round_


def draw(client: TestClient, event_id: str, number: int = 1) -> dict[str, Any]:
    response = client.post(f"/events/{event_id}/rounds/{number}/batches")
    assert response.status_code == 201, response.text
    batch: dict[str, Any] = response.json()
    return batch


def resolve(client: TestClient) -> int:
    """One resolver pass, run on the app's own event loop."""
    assert client.portal is not None
    resolver: Resolver = client.app.state.resolver  # type: ignore[attr-defined]
    return client.portal.call(resolver.resolve_due)


def at(beacon_round: int) -> datetime:
    return datetime.fromtimestamp(round_time(beacon_round), UTC)


async def audit_records(url: str, event_id: str) -> list[tuple[str, dict[str, Any]]]:
    engine = create_engine(url)
    async with create_sessionmaker(engine)() as session:
        records = await AuditRepository(session, uuid.UUID(event_id)).records()
    await engine.dispose()
    return [(r.type, dict(r.payload)) for r in records]


def statuses(client: TestClient, event_id: str) -> list[str]:
    return [b["status"] for b in client.get(f"/events/{event_id}/rounds/1").json()["batches"]]


def wait_for(condition: Callable[[], bool], timeout: float = 5.0) -> None:
    deadline = time.monotonic() + timeout
    while not condition():
        assert time.monotonic() < deadline, "timed out"
        time.sleep(0.02)


def revealed(
    client: TestClient, clock: FakeClock, beacons: FakeBeacons, event_id: str, number: int = 1
) -> dict[str, Any]:
    """Draw the round's next batch and resolve it."""
    batch = draw(client, event_id, number)
    clock.now = at(batch["beacon_round"])
    beacons.publish(batch["beacon_round"], bytes([batch["beacon_round"] % 256]) * 32)
    assert resolve(client) == 1
    state = client.get(f"/events/{event_id}/rounds/{number}").json()
    batch_state: dict[str, Any] = state["batches"][-1]
    return batch_state
