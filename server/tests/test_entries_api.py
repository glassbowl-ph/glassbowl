"""Importing, listing, exporting and freezing entry lists through the API, against Postgres."""

import asyncio
import csv
import io
import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from drawing import audit_records
from fakes import SignIn
from fastapi.testclient import TestClient
from paid import set_plan
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from xlsx import workbook

from glassbowl_draw.merkle import (
    entry_leaf,
    entry_leaf_from_hash,
    merkle_root,
    private_columns_hash,
)
from glassbowl_server.db import create_engine

pytestmark = pytest.mark.db

CSV = b"Ticket,Name,Email\nT-1,Ada,ada@example.com\nT-2,=HYPERLINK(1),bob@example.com\n"


def _event(client: TestClient) -> str:
    event_id: str = client.post("/events", json={"name": "Spring fair"}).json()["id"]
    return event_id


def _upload(
    client: TestClient, event_id: str, name: str, data: bytes, **form: str
) -> dict[str, object]:
    response = client.post(
        f"/events/{event_id}/entries/import", files={"file": (name, data)}, data=form
    )
    assert response.status_code == 200, response.text
    body: dict[str, object] = response.json()
    return body


def _entries(client: TestClient, event_id: str) -> list[dict[str, object]]:
    entries: list[dict[str, object]] = client.get(f"/events/{event_id}/entries").json()["entries"]
    return entries


def test_a_paste_becomes_entries_with_assigned_ids(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    response = ada.post(f"/events/{event_id}/entries/paste", json={"text": "Ada\n\nBob\n"})
    assert response.json() == {"format": "paste", "count": 2, "auto_ids": True}
    assert _entries(ada, event_id) == [
        {
            "position": 0,
            "id": "GB-0001",
            "label": "Ada",
            "row": 1,
            "private_hash": private_columns_hash({"label": "Ada"}),
        },
        {
            "position": 1,
            "id": "GB-0002",
            "label": "Bob",
            "row": 3,
            "private_hash": private_columns_hash({"label": "Bob"}),
        },
    ]


def _paste(client: TestClient, event_id: str, lines: int) -> Any:
    text_ = "\n".join(f"Entrant {n}" for n in range(lines))
    return client.post(f"/events/{event_id}/entries/paste", json={"text": text_}).json()


def test_a_free_paste_takes_up_to_the_free_limit(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    assert _paste(ada, event_id, 1000)["count"] == 1000
    refused = _paste(ada, event_id, 1001)
    assert refused["error"] == {
        "code": "invalid_input",
        "message": "paste up to 1,000 lines; for more, upload a CSV, Excel or TXT file",
        "details": {"lines": 1001, "limit": 1000},
    }


def test_an_event_pass_paste_takes_up_to_the_pass_limit(sign_in: SignIn, database_url: str) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    set_plan(database_url, event_id)
    assert _paste(ada, event_id, 3000)["count"] == 3000
    refused = _paste(ada, event_id, 3001)
    assert refused["error"]["details"] == {"lines": 3001, "limit": 3000}


def test_a_csv_with_id_and_label_columns(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    summary = _upload(ada, event_id, "list.csv", CSV, id_column="Ticket", label_column="Name")
    assert summary == {"format": "csv", "count": 2, "auto_ids": False}
    assert [(e["id"], e["label"], e["row"]) for e in _entries(ada, event_id)] == [
        ("T-1", "Ada", 2),
        ("T-2", "=HYPERLINK(1)", 3),
    ]
    assert "ada@example.com" not in ada.get(f"/events/{event_id}/entries").text


def test_without_a_label_column_the_id_is_shown(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    _upload(ada, event_id, "list.csv", CSV, id_column="Ticket")
    assert [e["label"] for e in _entries(ada, event_id)] == ["T-1", "T-2"]


def test_duplicate_ids_are_refused_with_their_rows(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    response = ada.post(
        f"/events/{event_id}/entries/import",
        files={"file": ("list.csv", b"id\nA\nB\nA\n")},
        data={"id_column": "id"},
    )
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "duplicate_ids"
    assert error["details"] == {"duplicates": [{"id": "A", "rows": [2, 4]}]}
    assert _entries(ada, event_id) == []


def test_an_excel_upload_is_inspected_then_imported_from_the_chosen_sheet(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    data = workbook({"Notes": [["x"], ["y"]], "Entrants": [["Name"], ["Ada"], ["Bob"], ["Cy"]]})
    inspection = ada.post(
        f"/events/{event_id}/entries/inspect",
        files={"file": ("list.xlsx", data)},
        data={"sheet": "Entrants"},
    ).json()
    assert inspection == {
        "format": "xlsx",
        "rows": 3,
        "headers": ["Name"],
        "preview": [["Ada"], ["Bob"], ["Cy"]],
        "sheets": ["Notes", "Entrants"],
        "sheet": "Entrants",
    }
    summary = _upload(ada, event_id, "list.xlsx", data, sheet="Entrants", label_column="Name")
    assert summary == {"format": "xlsx", "count": 3, "auto_ids": True}
    assert [(e["id"], e["label"]) for e in _entries(ada, event_id)][-1] == ("GB-0003", "Cy")


def test_a_txt_upload(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    lines = "\n".join(f"Entrant {n}" for n in range(1, 26)).encode()  # no 10-line limit for files
    assert _upload(ada, event_id, "list.txt", lines)["count"] == 25


def test_a_new_import_replaces_the_list_until_it_is_frozen(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    ada.post(f"/events/{event_id}/entries/paste", json={"text": "Ada\nBob"})
    ada.post(f"/events/{event_id}/entries/paste", json={"text": "Cy"})
    assert [e["label"] for e in _entries(ada, event_id)] == ["Cy"]


def test_entries_can_be_searched_by_id_or_label(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    ada.post(f"/events/{event_id}/entries/paste", json={"text": "Ana Reyes\nBen Cruz\n50%_off"})

    def search(q: str) -> tuple[int, list[str]]:
        page = ada.get(f"/events/{event_id}/entries", params={"q": q}).json()
        return page["total"], [e["label"] for e in page["entries"]]

    assert search("reyes") == (1, ["Ana Reyes"])
    assert search("GB-0002") == (1, ["Ben Cruz"])
    assert search("gb-000") == (3, ["Ana Reyes", "Ben Cruz", "50%_off"])
    assert search("%") == (1, ["50%_off"])  # wildcards are matched literally
    assert search("_") == (1, ["50%_off"])
    assert search("  ") == (3, ["Ana Reyes", "Ben Cruz", "50%_off"])  # blank is no filter
    assert search("zz") == (0, [])


def test_the_id_to_row_export_is_spreadsheet_safe(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    _upload(ada, event_id, "list.csv", CSV, label_column="Name")
    response = ada.get(f"/events/{event_id}/entries/export.csv")
    assert response.headers["content-type"].startswith("text/csv")
    assert list(csv.reader(io.StringIO(response.text))) == [
        ["id", "row", "label"],
        ["GB-0001", "2", "Ada"],
        ["GB-0002", "3", "'=HYPERLINK(1)"],
    ]


def test_freezing_logs_the_merkle_root_and_ends_changes(sign_in: SignIn, database_url: str) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    _upload(ada, event_id, "list.csv", CSV, id_column="Ticket", label_column="Name")

    frozen = ada.post(f"/events/{event_id}/entries/freeze").json()
    expected = merkle_root(
        [
            entry_leaf("T-1", {"Name": "Ada", "Email": "ada@example.com"}),
            entry_leaf("T-2", {"Name": "=HYPERLINK(1)", "Email": "bob@example.com"}),
        ]
    )
    assert frozen == {"count": 2, "pool_root": expected.hex()}
    event = ada.get(f"/events/{event_id}").json()
    assert event["pool_root"] == expected.hex() and event["frozen_at"] is not None
    assert ada.get(f"/events/{event_id}/entries").json()["frozen"] is True

    audit = asyncio.run(audit_records(database_url, event_id))
    ada_id = ada.get("/me").json()["id"]
    assert audit[-2] == (
        "entries.imported",
        {"source": "csv", "count": 2, "autoIds": False, "by": ada_id},
    )
    assert audit[-1] == ("entries.frozen", {"count": 2, "poolRoot": expected.hex(), "by": ada_id})

    again = ada.post(f"/events/{event_id}/entries/paste", json={"text": "Cy"})
    refreeze = ada.post(f"/events/{event_id}/entries/freeze")
    assert (again.status_code, refreeze.status_code) == (409, 409)
    assert len(_entries(ada, event_id)) == 2


def test_an_empty_list_cannot_be_frozen(sign_in: SignIn) -> None:
    ada = sign_in("ada@example.com")
    response = ada.post(f"/events/{_event(ada)}/entries/freeze")
    assert response.status_code == 409


def test_operators_import_export_and_freeze_the_list_and_the_log_names_them(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    set_plan(database_url, event_id)
    ada.post(f"/events/{event_id}/entries/paste", json={"text": "Ada"})
    ada.post(f"/events/{event_id}/operators", json={"email": "cy@example.com"})
    cy, bob = sign_in("cy@example.com"), sign_in("bob@example.com")

    assert cy.get(f"/events/{event_id}/entries").status_code == 200
    inspected = cy.post(f"/events/{event_id}/entries/inspect", files={"file": ("l.csv", CSV)})
    assert inspected.status_code == 200 and inspected.json()["rows"] == 2
    _upload(cy, event_id, "list.csv", CSV, id_column="Ticket", label_column="Name")  # replaces
    assert cy.post(f"/events/{event_id}/entries/paste", json={"text": "Cy\nDee"}).is_success
    assert cy.get(f"/events/{event_id}/entries/export.csv").status_code == 200
    assert cy.post(f"/events/{event_id}/entries/freeze").status_code == 200
    assert ada.get(f"/events/{event_id}").json()["frozen_at"] is not None
    # Deleting the private columns stays the owner's.
    assert cy.delete(f"/events/{event_id}/entries/private").status_code == 403

    cy_id = cy.get("/me").json()["id"]
    audit = asyncio.run(audit_records(database_url, event_id))
    by = [(t, p["by"]) for t, p in audit if t.startswith("entries.")]
    assert by[-3:] == [
        ("entries.imported", cy_id),
        ("entries.imported", cy_id),
        ("entries.frozen", cy_id),
    ]
    assert bob.get(f"/events/{event_id}/entries").status_code == 404
    assert bob.post(f"/events/{event_id}/entries/paste", json={"text": "x"}).status_code == 404


async def _execute(url: str, statement: str) -> None:
    engine = create_engine(url)
    try:
        async with engine.begin() as connection:
            await connection.execute(text(statement))
    finally:
        await engine.dispose()


@pytest.mark.parametrize(
    "statement",
    [
        "UPDATE entries SET public_id = 'forged'",
        "DELETE FROM entries",
        "INSERT INTO entries (event_id, position, public_id, private_hash, source_row)"
        " SELECT id, 99, 'extra', repeat('0', 64), 99 FROM events",
        "UPDATE events SET pool_root = NULL, frozen_at = NULL",
        "UPDATE events SET pool_root = decode(repeat('00', 32), 'hex')",
    ],
)
def test_the_database_keeps_a_frozen_list_and_its_root_unchanged(
    sign_in: SignIn, owner_database_url: str, statement: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    ada.post(f"/events/{event_id}/entries/paste", json={"text": "Ada\nBob"})
    ada.post(f"/events/{event_id}/entries/freeze")
    with pytest.raises(DBAPIError, match="frozen"):
        asyncio.run(_execute(owner_database_url, statement))


def test_oversized_bodies_are_refused_before_anything_reads_them(client: TestClient) -> None:
    # Not signed in: the limit applies before sign-in and form parsing.
    big = b"x" * (11 * 1024 * 1024)
    declared = client.post(
        f"/events/{uuid.uuid4()}/entries/import", files={"file": ("list.csv", big)}
    )
    assert declared.status_code == 413
    assert declared.json()["error"]["code"] == "too_large"

    def chunks() -> Iterator[bytes]:
        for _ in range(12):
            yield b"x" * (1024 * 1024)

    streamed = client.post(
        f"/events/{uuid.uuid4()}/entries/paste",
        content=chunks(),
        headers={"content-type": "application/json"},
    )
    assert streamed.status_code == 413


def test_private_data_can_be_cleared_after_the_freeze_and_the_root_still_checks_out(
    sign_in: SignIn, database_url: str
) -> None:
    ada = sign_in("ada@example.com")
    event_id = _event(ada)
    _upload(ada, event_id, "list.csv", CSV, id_column="Ticket", label_column="Name")
    root = ada.post(f"/events/{event_id}/entries/freeze").json()["pool_root"]

    # As the app's restricted role: the retention clean-up, then an attempt at more.
    asyncio.run(_execute(database_url, "UPDATE entries SET private = NULL, label = NULL"))
    with pytest.raises(DBAPIError, match="permission denied"):
        asyncio.run(_execute(database_url, "UPDATE entries SET public_id = 'forged'"))

    listed = _entries(ada, event_id)
    assert [e["label"] for e in listed] == ["T-1", "T-2"]  # the ID stands in for the label
    leaves = [entry_leaf_from_hash(str(e["id"]), str(e["private_hash"])) for e in listed]
    assert merkle_root(leaves).hex() == root
