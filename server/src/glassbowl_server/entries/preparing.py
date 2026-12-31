"""Reading an upload into entries, hashing them and computing a list's pool root: pure CPU work
for up to 20,000 rows, run in the CPU worker process (``glassbowl_server.cpu``). This module is
what that process imports, so it stays light: no database, no web framework beyond the errors."""

from dataclasses import dataclass

from glassbowl_draw.merkle import entry_leaf_from_hash, merkle_root, private_columns_hash
from glassbowl_server.entries import parsing
from glassbowl_server.entries.parsing import ParsedEntry, SourceFormat, Table

PREVIEW_ROWS = 5


@dataclass(frozen=True)
class Inspection:
    """What an upload holds, so the organiser can pick the sheet and the ID and label columns."""

    format: SourceFormat
    rows: int
    headers: list[str]
    preview: list[list[str]]
    sheets: list[str]
    sheet: str | None


@dataclass(frozen=True)
class ColumnChoice:
    """For CSV and Excel: which sheet, which column holds public IDs (none: assign them) and which
    holds display labels (none: show the ID). Ignored for TXT."""

    id_column: str | None = None
    label_column: str | None = None
    sheet: str | None = None


@dataclass(frozen=True)
class Prepared:
    """An upload read into entries, with each one's ``private_columns_hash``."""

    entries: list[ParsedEntry]
    private_hashes: list[str]
    auto_ids: bool


def _read_table(source: SourceFormat, data: bytes, sheet: str | None) -> Table:
    return parsing.read_xlsx(data, sheet) if source is SourceFormat.XLSX else parsing.read_csv(data)


def inspect(source: SourceFormat, data: bytes, sheet: str | None) -> Inspection:
    if source is SourceFormat.TXT:
        lines = parsing.read_txt(data)
        preview = [[line] for _, line in lines[:PREVIEW_ROWS]]
        return Inspection(source, len(lines), [], preview, [], None)
    table = _read_table(source, data, sheet)
    preview = [cells for _, cells in table.rows[:PREVIEW_ROWS]]
    return Inspection(source, len(table.rows), table.headers, preview, table.sheets, table.sheet)


def _prepared(entries: list[ParsedEntry], *, auto_ids: bool) -> Prepared:
    hashes = [private_columns_hash(entry.private) for entry in entries]
    return Prepared(entries, hashes, auto_ids)


def prepare_file(source: SourceFormat, data: bytes, choice: ColumnChoice) -> Prepared:
    if source is SourceFormat.TXT:
        return _prepared(parsing.entries_from_lines(parsing.read_txt(data)), auto_ids=True)
    table = _read_table(source, data, choice.sheet)
    entries = parsing.entries_from_table(
        table, id_column=choice.id_column, label_column=choice.label_column
    )
    return _prepared(entries, auto_ids=choice.id_column is None)


def prepare_paste(text: str, limit: int) -> Prepared:
    """A paste of up to ``limit`` non-blank lines: the event's plan limit."""
    lines = parsing.read_lines(text, limit=limit)
    return _prepared(parsing.entries_from_lines(lines), auto_ids=True)


def pool_root(entries: list[tuple[str, str]]) -> bytes:
    """The Merkle root over ``(public_id, private_hash)`` pairs, in list order."""
    return merkle_root([entry_leaf_from_hash(public_id, digest) for public_id, digest in entries])
