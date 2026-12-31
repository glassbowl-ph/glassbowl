import io
import zipfile
from datetime import date, datetime

import pytest
from xlsx import workbook

from glassbowl_server.entries.parsing import (
    MAX_ENTRIES,
    MAX_FILE_BYTES,
    MAX_UNZIPPED_BYTES,
    SourceFormat,
    assign_ids,
    entries_from_lines,
    entries_from_table,
    format_for,
    read_csv,
    read_lines,
    read_txt,
    read_xlsx,
)
from glassbowl_server.errors import DuplicateIdsError, InvalidInputError, MissingIdsError

CSV = b"Ticket,Name,Email\nT-1,Ada,ada@example.com\n\nT-2,Bob,bob@example.com\n"


def test_csv_rows_keep_their_file_row_numbers_and_skip_blank_rows() -> None:
    table = read_csv(CSV)
    assert table.headers == ["Ticket", "Name", "Email"]
    assert [number for number, _ in table.rows] == [2, 4]


def test_the_id_column_is_public_and_every_other_column_is_private() -> None:
    entries = entries_from_table(read_csv(CSV), id_column="Ticket", label_column="Name")
    first = entries[0]
    assert (first.public_id, first.label, first.source_row) == ("T-1", "Ada", 2)
    assert first.private == {"Name": "Ada", "Email": "ada@example.com"}  # the label is hashed too


def test_without_an_id_column_ids_are_assigned_in_row_order() -> None:
    entries = entries_from_table(read_csv(CSV), id_column=None, label_column=None)
    assert [e.public_id for e in entries] == ["GB-0001", "GB-0002"]
    assert entries[0].label is None
    assert entries[0].private == {"Ticket": "T-1", "Name": "Ada", "Email": "ada@example.com"}


@pytest.mark.parametrize(
    ("count", "first", "last"),
    [(1, "GB-0001", "GB-0001"), (9999, "GB-0001", "GB-9999"), (10000, "GB-00001", "GB-10000")],
)
def test_assigned_ids_are_zero_padded_to_the_list_size(count: int, first: str, last: str) -> None:
    ids = assign_ids(count)
    assert (ids[0], ids[-1]) == (first, last)


def test_duplicate_ids_are_rejected_with_their_rows() -> None:
    data = b"id,name\nA,1\nB,2\nA,3\nC,4\nB,5\nA,6\n"
    with pytest.raises(DuplicateIdsError) as caught:
        entries_from_table(read_csv(data), id_column="id", label_column=None)
    assert caught.value.details == {
        "duplicates": [{"id": "A", "rows": [2, 4, 7]}, {"id": "B", "rows": [3, 6]}]
    }
    assert "A (rows 2, 4, 7)" in caught.value.message


def test_rows_without_an_id_are_rejected_by_their_row_in_the_file() -> None:
    with pytest.raises(MissingIdsError) as caught:
        entries_from_table(read_csv(b"id,name\nA,1\n ,2\n"), id_column="id", label_column=None)
    assert caught.value.details == {"rows": [3]}
    assert caught.value.message == "row 3 has no ID (counting the header as row 1)"


def test_blank_and_repeated_ids_are_reported_together() -> None:
    data = b"id,name\nA,1\n,2\nA,3\n,4\n"
    with pytest.raises(MissingIdsError) as caught:
        entries_from_table(read_csv(data), id_column="id", label_column=None)
    assert caught.value.details == {"rows": [3, 5], "duplicates": [{"id": "A", "rows": [2, 4]}]}
    assert caught.value.message.startswith("rows 3, 5 have no ID")
    assert caught.value.message.endswith("and 1 ID repeats")


@pytest.mark.parametrize(
    "data",
    [
        b"id;name\nA;Ada\nB;Bob\n",
        b"id\tname\nA\tAda\nB\tBob\n",
        b"\xef\xbb\xbfid,name\nA,Ada\nB,Bob\n",
        b'"id","name"\n"A","Ada"\n"B","Bob"\n',
    ],
    ids=["semicolons", "tabs", "BOM", "quoted"],
)
def test_common_csv_dialects_are_read(data: bytes) -> None:
    table = read_csv(data)
    assert table.headers == ["id", "name"]
    assert [cells for _, cells in table.rows] == [["A", "Ada"], ["B", "Bob"]]


def test_windows_1252_csvs_are_read() -> None:
    table = read_csv("id,name\nA,Zoë\n".encode("cp1252"))
    assert table.rows[0][1] == ["A", "Zoë"]


def test_quoted_commas_and_newlines_stay_in_one_cell() -> None:
    table = read_csv(b'id,name\nA,"Lovelace, Ada"\nB,"two\nlines"\n')
    assert [cells[1] for _, cells in table.rows] == ["Lovelace, Ada", "two\nlines"]


def test_missing_and_repeated_header_names() -> None:
    table = read_csv(b"id,,name\nA,x,Ada,extra\n")
    assert table.headers == ["id", "Column B", "name", "Column D"]
    with pytest.raises(InvalidInputError, match="unique"):
        read_csv(b"id,name,name\nA,x,y\n")


def test_a_header_without_rows_is_rejected() -> None:
    with pytest.raises(InvalidInputError, match="no entries"):
        read_csv(b"id,name\n")


def test_column_choices_must_exist_and_differ() -> None:
    table = read_csv(CSV)
    with pytest.raises(InvalidInputError) as caught:
        entries_from_table(table, id_column="Nope", label_column=None)
    assert caught.value.details == {"columns": ["Ticket", "Name", "Email"]}
    with pytest.raises(InvalidInputError, match="different"):
        entries_from_table(table, id_column="Name", label_column="Name")


def test_excel_sheets_are_listed_and_the_chosen_one_is_read() -> None:
    data = workbook(
        {
            "Summary": [["nothing"], ["here"]],
            "Entrants": [
                ["No", "Name", "Joined", "Paid", "Score"],
                [1, "Ada", date(2027, 3, 1), True, 2.5],
                [2.0, "Bob", None, False, 3],
            ],
        }
    )
    assert read_xlsx(data).sheet == "Summary"
    table = read_xlsx(data, "Entrants")
    assert table.sheets == ["Summary", "Entrants"]
    assert [cells for _, cells in table.rows] == [
        ["1", "Ada", "2027-03-01", "TRUE", "2.5"],
        ["2", "Bob", "", "FALSE", "3"],
    ]


def test_an_unknown_sheet_lists_the_real_ones() -> None:
    with pytest.raises(InvalidInputError) as caught:
        read_xlsx(workbook({"A": [["x"], ["y"]]}), "B")
    assert caught.value.details == {"sheets": ["A"]}


def test_a_file_that_is_not_a_workbook_is_rejected() -> None:
    with pytest.raises(InvalidInputError, match="xlsx"):
        read_xlsx(b"not a zip file")


def test_txt_lines_become_labels_with_assigned_ids() -> None:
    entries = entries_from_lines(read_txt(b"Ada\n\n  Bob  \r\nCy\n"))
    assert [(e.public_id, e.label, e.source_row) for e in entries] == [
        ("GB-0001", "Ada", 1),
        ("GB-0002", "Bob", 3),
        ("GB-0003", "Cy", 4),
    ]
    assert entries[0].private == {"label": "Ada"}


def test_a_paste_may_have_at_most_its_limit_of_lines() -> None:
    three = "\n".join(f"Entrant {n}" for n in range(3)) + "\n\n\n"
    assert len(read_lines(three, limit=3)) == 3  # blank lines don't count
    with pytest.raises(InvalidInputError, match="upload") as caught:
        read_lines(three + "one more", limit=3)
    assert caught.value.details == {"lines": 4, "limit": 3}


def test_the_paste_limit_is_written_with_thousands_separators() -> None:
    with pytest.raises(InvalidInputError, match="paste up to 1,000 lines"):
        read_lines("\n".join(["x"] * 1001), limit=1000)


def test_an_all_blank_paste_is_rejected() -> None:
    with pytest.raises(InvalidInputError, match="blank"):
        read_lines("\n  \n", limit=3)


@pytest.mark.parametrize(
    ("name", "expected"),
    [("list.CSV", SourceFormat.CSV), ("a.b.xlsx", SourceFormat.XLSX), ("n.txt", SourceFormat.TXT)],
)
def test_the_format_follows_the_file_extension(name: str, expected: SourceFormat) -> None:
    assert format_for(name) is expected


@pytest.mark.parametrize("name", ["list.xls", "list.numbers", "list"])
def test_other_formats_are_rejected(name: str) -> None:
    with pytest.raises(InvalidInputError, match="csv"):
        format_for(name)


def test_lists_and_files_have_size_limits() -> None:
    with pytest.raises(InvalidInputError, match="MB"):
        read_csv(b"x" * (MAX_FILE_BYTES + 1))
    lines = [(n, f"e{n}") for n in range(1, MAX_ENTRIES + 2)]
    with pytest.raises(InvalidInputError, match="at most"):
        entries_from_lines(lines)


def test_csv_rows_count_records_not_physical_lines() -> None:
    table = read_csv(b'id,name\nA,"two\nlines"\nB,Bob\n')
    assert [number for number, _ in table.rows] == [2, 3]


def test_only_double_quotes_quote_csv_cells() -> None:
    table = read_csv(b"id,name\n1,'Ann'\n2,'Bob'\n")
    assert [cells[1] for _, cells in table.rows] == ["'Ann'", "'Bob'"]


@pytest.mark.parametrize("encoding", ["utf-16", "utf-16-be"])
def test_utf16_text_with_a_bom_is_read(encoding: str) -> None:
    data = "id,name\nA,Zoë\n".encode(encoding)
    if encoding == "utf-16-be":
        data = b"\xfe\xff" + data
    assert read_csv(data).rows[0][1] == ["A", "Zoë"]


def test_binary_or_nul_text_is_refused() -> None:
    with pytest.raises(InvalidInputError, match="plain text"):
        read_txt(b"A\x00B\nC\n")


def test_overlong_ids_and_labels_are_refused_with_their_rows() -> None:
    data = f"id,name\nA,ok\n{'x' * 201},ok\n".encode()
    with pytest.raises(InvalidInputError, match="IDs can be at most") as caught:
        entries_from_table(read_csv(data), id_column="id", label_column=None)
    assert caught.value.details == {"rows": [3]}
    with pytest.raises(InvalidInputError, match="labels"):
        entries_from_lines([(1, "y" * 501)])


def test_excel_numbers_and_dates_are_written_as_excel_shows_them() -> None:
    data = workbook(
        {
            "S": [
                ["a", "b", "c", "d"],
                [0.1 + 0.2, 12345678901234567890, 1e15, datetime(2027, 3, 1, 9, 30)],
            ]
        }
    )
    assert read_xlsx(data).rows[0][1] == [
        "0.3",
        "1.23456789012346e+19",
        "1e+15",
        "2027-03-01T09:30:00",
    ]


def test_excel_formulas_without_a_saved_result_are_refused() -> None:
    data = workbook({"S": [["id", "total"], ["A", "=1+1"]]})
    with pytest.raises(InvalidInputError, match="formula") as caught:
        read_xlsx(data)
    assert caught.value.details == {"rows": [2]}


def test_excel_duplicate_ids_are_refused_with_their_rows() -> None:
    data = workbook({"S": [["id"], ["A"], ["B"], ["A"]]})
    with pytest.raises(DuplicateIdsError) as caught:
        entries_from_table(read_xlsx(data), id_column="id", label_column=None)
    assert caught.value.details == {"duplicates": [{"id": "A", "rows": [2, 4]}]}


def test_a_workbook_that_unpacks_to_far_more_than_its_size_is_refused() -> None:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("xl/sharedStrings.xml", b"\0" * (MAX_UNZIPPED_BYTES + 1))
    with pytest.raises(InvalidInputError, match="unpacked"):
        read_xlsx(buffer.getvalue())


def test_reading_stops_as_soon_as_a_file_has_too_many_rows() -> None:
    data = ("id\n" + "\n".join(str(n) for n in range(MAX_ENTRIES + 5))).encode()
    with pytest.raises(InvalidInputError, match="at most"):
        read_csv(data)
