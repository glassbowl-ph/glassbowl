"""Reading entry lists from CSV, Excel, TXT and pasted text. Pure functions, no database.

Every value becomes a string with surrounding whitespace removed, because the Merkle leaf
(``glassbowl_draw.merkle.entry_leaf``) hashes strings only. Rows are numbered as the organiser sees
them in their file: the header is row 1 of a CSV or sheet, and line 1 is the first line of a TXT.
"""

import codecs
import csv
import io
import re
import zipfile
from collections import defaultdict
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, time
from enum import StrEnum
from typing import Any

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter

from glassbowl_server.errors import DuplicateIdsError, InvalidInputError, MissingIdsError

MAX_ENTRIES = 20_000
"""The largest list any plan allows; plan limits below this are enforced at freeze."""
MAX_FILE_BYTES = 10 * 1024 * 1024
PASTE_LINE_LIMIT = 10
LABEL_KEY = "label"
"""The private column a TXT or pasted line is stored under."""


class SourceFormat(StrEnum):
    CSV = "csv"
    XLSX = "xlsx"
    TXT = "txt"
    PASTE = "paste"


@dataclass(frozen=True)
class Table:
    """A CSV or sheet: unique header names and the data rows, each with its row number."""

    headers: list[str]
    rows: list[tuple[int, list[str]]]
    sheets: list[str] = field(default_factory=list)
    sheet: str | None = None


@dataclass(frozen=True)
class ParsedEntry:
    public_id: str
    label: str | None
    private: dict[str, str]
    """Every column except the ID, the label included, so the pool root binds the label too."""
    source_row: int


def format_for(filename: str) -> SourceFormat:
    extension = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    formats = {"csv": SourceFormat.CSV, "xlsx": SourceFormat.XLSX, "txt": SourceFormat.TXT}
    if extension not in formats:
        raise InvalidInputError("upload a .csv, .xlsx or .txt file")
    return formats[extension]


def _check_size(data: bytes) -> None:
    if len(data) > MAX_FILE_BYTES:
        raise InvalidInputError(f"files can be at most {MAX_FILE_BYTES // (1024 * 1024)} MB")


def _decode(data: bytes) -> str:
    """UTF-16 with a BOM (Excel's "Unicode text"), UTF-8 (with or without a BOM), else
    Windows-1252, the usual encoding of Excel's CSVs. Text with NUL characters is refused: it
    means a binary file or an undetected UTF-16 one, and Postgres can't store it anyway."""
    try:
        if data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
            text = data.decode("utf-16")
        else:
            try:
                text = data.decode("utf-8-sig")
            except UnicodeDecodeError:
                text = data.decode("cp1252")
    except UnicodeDecodeError:
        raise InvalidInputError("the file isn't UTF-8, UTF-16 or Windows-1252 text") from None
    if "\x00" in text:
        raise InvalidInputError("the file isn't plain text: save it as CSV (UTF-8) or TXT")
    return text


def _table(
    raw_rows: Iterable[tuple[int, list[str]]],
) -> tuple[list[str], list[tuple[int, list[str]]]]:
    """Header from the first non-empty row; empty rows dropped; short rows padded. Stops reading
    as soon as there are more rows than any list may hold, so a huge file isn't built in memory."""
    rows: list[tuple[int, list[str]]] = []
    for number, cells in raw_rows:
        stripped = [cell.strip() for cell in cells]
        if any(stripped):
            rows.append((number, stripped))
            if len(rows) > MAX_ENTRIES + 1:  # the header plus one entry too many
                raise InvalidInputError(f"a list can hold at most {MAX_ENTRIES:,} entries")
    if not rows:
        raise InvalidInputError("the file has no rows")
    _, header_cells = rows[0]
    width = max(len(cells) for _, cells in rows)
    headers = [
        cell or f"Column {get_column_letter(index + 1)}"
        for index, cell in enumerate(header_cells + [""] * (width - len(header_cells)))
    ]
    repeated = sorted({h for h in headers if headers.count(h) > 1})
    if repeated:
        raise InvalidInputError(f"column names must be unique; repeated: {', '.join(repeated)}")
    data = [(number, cells + [""] * (width - len(cells))) for number, cells in rows[1:]]
    if not data:
        raise InvalidInputError("the file has a header row but no entries")
    return headers, data


def read_csv(data: bytes) -> Table:
    _check_size(data)
    text = _decode(data)
    try:
        delimiter = csv.Sniffer().sniff(text[:8192], ",;\t").delimiter
    except csv.Error:
        delimiter = ","
    try:
        # Only the delimiter is sniffed; quoting is always the standard double quote.
        reader = csv.reader(io.StringIO(text, newline=""), csv.excel, delimiter=delimiter)
        # Records, not physical lines: a quoted cell with a line break is still one row, as a
        # spreadsheet shows it.
        headers, rows = _table(enumerate(reader, start=1))
    except csv.Error as error:
        raise InvalidInputError(f"the CSV can't be read: {error}") from None
    return Table(headers, rows)


EXCEL_DIGITS = 15
"""Excel keeps 15 significant digits, so numbers are written as it would show them."""
MAX_UNZIPPED_BYTES = 200 * 1024 * 1024


def _cell_text(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, int | float):
        return _number_text(value)
    if isinstance(value, datetime) and value.time() == time(0):
        return value.date().isoformat()
    if isinstance(value, datetime | date | time):
        return value.isoformat()
    return str(value)


def _number_text(value: float) -> str:
    if float(value).is_integer() and abs(value) < 10**EXCEL_DIGITS:
        return str(int(value))
    return format(value, f".{EXCEL_DIGITS}g")


def _check_unzipped_size(data: bytes) -> None:
    """Refuse workbooks that inflate far beyond their file size (zip bombs)."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            unzipped = sum(info.file_size for info in archive.infolist())
    except zipfile.BadZipFile:
        raise InvalidInputError("the file isn't a readable .xlsx workbook") from None
    if unzipped > MAX_UNZIPPED_BYTES:
        raise InvalidInputError("the workbook is too large once unpacked")


_FORMULA = re.compile(rb"<(?:[\w.-]+:)?f[\s>/]")
"""A formula element in worksheet XML (``<f>``, ``<f t="shared" .../>``, or with a prefix)."""
_NOT_SHEETS = ("xl/sharedStrings.xml", "xl/styles.xml", "xl/theme/")


def _has_formulas(data: bytes) -> bool:
    """Whether the workbook may hold a formula. Most uploads are exports with none, and then one
    pass over it is enough. Every XML part is scanned, not just ``xl/worksheets/``, because a
    workbook may keep its sheets anywhere its relationships say; a false alarm only costs the
    second pass."""
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        for info in archive.infolist():
            name = info.filename
            if name.endswith(".xml") and not name.startswith(_NOT_SHEETS):
                with archive.open(info) as part:
                    if _FORMULA.search(part.read()):
                        return True
    return False


def _sheet_rows(data: bytes, name: str) -> Iterator[tuple[int, list[str]]]:
    """Rows of cell texts. A formula without a saved result (a workbook written by a program,
    never opened and saved in Excel) is refused rather than read as blank. Checking that needs
    the formulas as well as the saved values, a second pass, so it's done only for workbooks
    that have formulas."""
    if not _has_formulas(data):
        values = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        try:
            for number, cached in enumerate(values[name].iter_rows(values_only=True), start=1):
                yield number, [_cell_text(value) for value in cached]
        finally:
            values.close()
        return
    values = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    formulas = load_workbook(io.BytesIO(data), read_only=True, data_only=False)
    try:
        pairs = zip(
            values[name].iter_rows(values_only=True),
            formulas[name].iter_rows(values_only=True),
            strict=True,
        )
        for number, (cached, written) in enumerate(pairs, start=1):
            for value, formula in zip(cached, written, strict=True):
                if value is None and isinstance(formula, str) and formula.startswith("="):
                    raise InvalidInputError(
                        f"row {number} has a formula with no saved result: open the file in"
                        " Excel and save it, or paste the values",
                        {"rows": [number]},
                    )
            yield number, [_cell_text(value) for value in cached]
    finally:
        values.close()
        formulas.close()


def read_xlsx(data: bytes, sheet: str | None = None) -> Table:
    """The chosen sheet (the first if none is given) and the names of all sheets."""
    _check_size(data)
    _check_unzipped_size(data)
    try:
        workbook = load_workbook(io.BytesIO(data), read_only=True)
        sheets = list(workbook.sheetnames)
        workbook.close()
    except Exception:  # openpyxl raises many types for a file that isn't a workbook
        raise InvalidInputError("the file isn't a readable .xlsx workbook") from None
    name = sheet if sheet is not None else sheets[0]
    if name not in sheets:
        raise InvalidInputError(f"there's no sheet named {name!r}", {"sheets": sheets})
    headers, rows = _table(_sheet_rows(data, name))
    return Table(headers, rows, sheets, name)


def read_lines(text: str, *, limit: int | None = None) -> list[tuple[int, str]]:
    """Non-blank lines with their line numbers. ``limit`` caps how many there may be."""
    lines = [(n, line.strip()) for n, line in enumerate(text.splitlines(), start=1)]
    lines = [(n, line) for n, line in lines if line]
    if not lines:
        raise InvalidInputError("there are no entries: every line is blank")
    if limit is not None and len(lines) > limit:
        raise InvalidInputError(
            f"paste up to {limit} lines; for more, upload a CSV, Excel or TXT file",
            {"lines": len(lines), "limit": limit},
        )
    return lines


def read_txt(data: bytes) -> list[tuple[int, str]]:
    _check_size(data)
    return read_lines(_decode(data))


def assign_ids(count: int) -> list[str]:
    """``GB-0001``… in order, zero-padded to the list size (at least four digits)."""
    width = max(4, len(str(count)))
    return [f"GB-{n:0{width}d}" for n in range(1, count + 1)]


def _check_count(count: int) -> None:
    if count > MAX_ENTRIES:
        raise InvalidInputError(
            f"a list can hold at most {MAX_ENTRIES:,} entries; this has {count:,}"
        )


MAX_ID_LENGTH = 200
MAX_LABEL_LENGTH = 500


def _check_lengths(entries: Sequence[ParsedEntry]) -> None:
    long_ids = [e.source_row for e in entries if len(e.public_id) > MAX_ID_LENGTH]
    if long_ids:
        raise InvalidInputError(
            f"IDs can be at most {MAX_ID_LENGTH} characters; too long in rows {_rows(long_ids)}",
            {"rows": long_ids},
        )
    long_labels = [e.source_row for e in entries if e.label and len(e.label) > MAX_LABEL_LENGTH]
    if long_labels:
        raise InvalidInputError(
            f"labels can be at most {MAX_LABEL_LENGTH} characters;"
            f" too long in rows {_rows(long_labels)}",
            {"rows": long_labels},
        )


def entries_from_lines(lines: Sequence[tuple[int, str]]) -> list[ParsedEntry]:
    _check_count(len(lines))
    ids = assign_ids(len(lines))
    entries = [
        ParsedEntry(public_id, label, {LABEL_KEY: label}, number)
        for public_id, (number, label) in zip(ids, lines, strict=True)
    ]
    _check_lengths(entries)
    return entries


def entries_from_table(
    table: Table, *, id_column: str | None, label_column: str | None
) -> list[ParsedEntry]:
    """Entries from a CSV or sheet. Without ``id_column``, IDs are assigned in row order."""
    for name in (id_column, label_column):
        if name is not None and name not in table.headers:
            raise InvalidInputError(f"there's no column named {name!r}", {"columns": table.headers})
    if id_column is not None and id_column == label_column:
        raise InvalidInputError("the ID and label columns must be different")
    _check_count(len(table.rows))
    records = [
        (number, dict(zip(table.headers, cells, strict=True))) for number, cells in table.rows
    ]

    if id_column is None:
        ids = assign_ids(len(records))
    else:
        ids = [record[id_column] for _, record in records]
        blank = [
            number for (number, _), public_id in zip(records, ids, strict=True) if not public_id
        ]
        repeated = _repeated(ids, [number for number, _ in records])
        if blank:
            _reject_blank(blank, repeated)
        if repeated:
            summary = "; ".join(f"{i} (rows {_rows(n)})" for i, n in repeated[:SHOWN_IN_MESSAGES])
            raise DuplicateIdsError(
                f"IDs must be unique: {summary}{_more(len(repeated))}", _duplicates(repeated)
            )

    entries = [
        ParsedEntry(
            public_id,
            (record[label_column] or None) if label_column else None,
            {key: value for key, value in record.items() if key != id_column},
            number,
        )
        for public_id, (number, record) in zip(ids, records, strict=True)
    ]
    _check_lengths(entries)
    return entries


SHOWN_IN_MESSAGES = 10
"""How many duplicates or rows an error message spells out; ``details`` always has them all."""


def _repeated(ids: Sequence[str], rows: Sequence[int]) -> list[tuple[str, list[int]]]:
    """Each non-blank ID that appears more than once, with its rows."""
    seen: defaultdict[str, list[int]] = defaultdict(list)
    for public_id, row in zip(ids, rows, strict=True):
        if public_id:
            seen[public_id].append(row)
    return [(public_id, numbers) for public_id, numbers in seen.items() if len(numbers) > 1]


def _duplicates(repeated: Sequence[tuple[str, list[int]]]) -> dict[str, Any]:
    return {"duplicates": [{"id": i, "rows": n} for i, n in repeated]}


def _reject_blank(blank: Sequence[int], repeated: Sequence[tuple[str, list[int]]]) -> None:
    """Names the rows with no ID by their row in the file, as "Row in file" does, and reports
    repeated IDs in the same answer, so one upload shows everything to fix."""
    which = f"row {blank[0]} has" if len(blank) == 1 else f"rows {_rows(blank)} have"
    message = f"{which} no ID (counting the header as row 1)"
    details: dict[str, Any] = {"rows": list(blank)}
    if repeated:
        message += f", and {len(repeated)} {'ID repeats' if len(repeated) == 1 else 'IDs repeat'}"
        details |= _duplicates(repeated)
    raise MissingIdsError(message, details)


def _rows(numbers: Sequence[int]) -> str:
    return ", ".join(str(n) for n in numbers[:SHOWN_IN_MESSAGES]) + _more(len(numbers))


def _more(count: int) -> str:
    return f" and {count - SHOWN_IN_MESSAGES} more" if count > SHOWN_IN_MESSAGES else ""
