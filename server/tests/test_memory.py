"""The memory line logged after each change (#28): what it reads, and when it's logged."""

import logging
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from glassbowl_server.api.memory_log import log_memory_after_changes
from glassbowl_server.memory import MB, Memory, _peak_resident, measure

LOGGER = "glassbowl_server.memory"


def test_the_container_figures_come_from_the_cgroup(tmp_path: Path) -> None:
    (tmp_path / "memory.current").write_text(f"{300 * MB}\n")
    (tmp_path / "memory.peak").write_text(f"{410 * MB}\n")
    memory = measure(cgroup=tmp_path, proc=tmp_path)
    assert (memory.container, memory.container_peak) == (300 * MB, 410 * MB)
    assert memory.api_peak > 0


def test_without_a_cgroup_only_the_processes_are_reported(tmp_path: Path) -> None:
    memory = measure(cgroup=tmp_path / "missing", proc=tmp_path)
    assert memory.container is None
    assert memory.describe().startswith("API peak ")


def test_a_process_peak_is_read_from_its_status(tmp_path: Path) -> None:
    (tmp_path / "42").mkdir()
    (tmp_path / "42" / "status").write_text(
        "Name:\tpython\nVmHWM:\t  92160 kB\nVmRSS:\t 81920 kB\n"
    )
    assert _peak_resident(42, tmp_path) == 90 * MB
    assert _peak_resident(43, tmp_path) is None


def test_the_line_names_each_figure() -> None:
    memory = Memory(
        container=300 * MB, container_peak=410 * MB, api_peak=150 * MB, worker_peak=90 * MB
    )
    assert memory.describe() == (
        "container 300 MB (peak 410 MB); API peak 150 MB; worker peak 90 MB"
    )


@pytest.fixture
def client() -> TestClient:
    app = FastAPI()
    app.middleware("http")(log_memory_after_changes)

    @app.get("/events/{event_id}/version")
    async def read(event_id: str) -> dict[str, str]:
        return {"event": event_id}

    @app.post("/events/{event_id}/entries/import")
    async def change(event_id: str) -> dict[str, str]:
        return {"event": event_id}

    return TestClient(app)


def test_a_change_logs_its_route_without_ids(
    client: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.INFO, logger=LOGGER):
        assert client.post("/events/abc-123/entries/import").status_code == 200
    [line] = [r.getMessage() for r in caplog.records if r.name == LOGGER]
    assert line.startswith("memory after POST /events/{event_id}/entries/import: ")
    assert "abc-123" not in line


def test_reads_log_nothing(client: TestClient, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO, logger=LOGGER):
        assert client.get("/events/abc-123/version").status_code == 200
    assert not [r for r in caplog.records if r.name == LOGGER]
