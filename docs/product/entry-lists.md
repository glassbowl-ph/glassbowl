# Entry lists

The organiser uploads the list once, picks which column is public, and locks it in before the first draw. After that, IDs and order never change, and the private columns are deleted after the event.

Related: [Overview](overview.md) · [Plans and payments](plans-and-payments.md) · [Accounts and security](accounts-and-security.md)

## Importing

The owner imports the list as CSV, Excel (.xlsx, choosing the sheet), TXT, or a paste of up to the event's plan limit of lines (1,000 on Free, 3,000 with the Event Pass; more is refused with `invalid_input` and `details` `{lines, limit}`, and the answer is to upload a file). `POST /events/{id}/entries/inspect` shows an upload's sheets, columns and first rows before choosing.

- **CSV and Excel:** the owner picks the public ID column (none: `GB-0001`… in row order, zero-padded to the list size) and an optional label column (none: the ID is shown). Every column except the ID is private, the label included, so the pool root binds it too. Duplicate or blank IDs are refused, with their rows in the file (the header is row 1, as in the Entries tab's "Row in file") listed in `details`: `duplicate_ids` for repeats, `missing_ids` for blanks, which lists any repeats in the same answer so one upload shows everything to fix. The Columns step names the rows and points to "None: give IDs GB-0001…" as the other way out.
- **TXT and paste:** one entry per line, blank lines dropped. The line is the label and IDs are assigned.
- **Values:** Excel numbers are written as Excel shows them (15 significant digits) and midnight dates as dates; a formula without a saved result is refused. CSV and TXT may be UTF-8, UTF-16 (with a BOM) or Windows-1252. Row numbers are the rows a spreadsheet shows.

## Limits

| Limit | Value |
|---|---|
| File size | 10 MB (larger requests are refused with 413 before anything reads them) |
| Entries | 20,000 (the hard ceiling; each plan sets its own limit below it) |
| ID length | 200 characters |
| Label length | 500 characters |
| Unpacked workbook | 200 MB |
| Uploads per account | `GB_LIMITS_IMPORTS_PER_ACCOUNT` (60 an hour) |

Plan limits (Free 1,000 entries, Event Pass 3,000) are checked at the freeze: see [Plans and payments](plans-and-payments.md). The setup steps say them early: the upload box names the event's plan and its limit, the Columns step flags a file with more rows than the plan covers as soon as it's read, and Check IDs blocks Continue over the limit, with the Event Pass offer where it would cover the list.

## Freezing (locking in)

`POST /events/{id}/entries/freeze` fixes IDs and order for good and logs `entries.frozen` with the count, the Merkle root (`poolRoot`) and who locked it (`by`, an account ID). The owner or an operator may lock it; whoever does needs a verified email (403 `email_unverified` otherwise), and Free's live events are counted for the event's owner either way.

- Each entry stores `private_hash`, the hash of its private columns, and the entry list returns it, so the root can be recomputed even after the columns are deleted.
- Database triggers reject any change to a frozen event's entries except clearing `private` and `label` (the app may update only those two columns), and any change to its `frozen_at` and `pool_root`.
- The plan can't change once the list is frozen (a trigger enforces it).
- Every round must fit the list: a round asking for more winners than its pool can hold is 422 `round_too_large`, after the plan limits are checked (see [Rounds](draws.md#rounds)). Check IDs and Lock in warn about it first, and Lock in stays off until it's fixed.

## Telling entrants their IDs

`GET /events/{id}/entries/export.csv` (owner or operator) is the ID-to-row export, so the organiser can tell entrants their numbers when IDs were assigned. Cells that would run as spreadsheet formulas are escaped.

## Retention

Every column but the ID (the label included) is private. It's kept for the event's retention period after the event (30 days by default, at most 365), then the retention sweep clears it. Public IDs, private hashes and the audit log stay, so the pool root, the draws and the audit bundle still verify.

"After the event" counts from the end of the later of the event's date and the day of its last audit record, in the event's time zone (UTC without one). So a wrongly set date, or draws that run past it, can't get the list deleted while the event is still going. An event with neither a date nor a frozen list isn't over, so nothing is due for it. The Entries tab says which it counted from: "30 days after the event", or, when the last record is later than the date, "after the latest change to the event", which another change moves.

The sweep runs at most every `GB_RETENTION_SWEEP_EVERY` (1 hour), and only when a request uses the database, never on a timer, so it never wakes the database on its own.

**Deleting them early.** The owner can delete the private columns at once (`DELETE /events/{id}/entries/private`, the event page's Entries tab), to honour an entrant's request to be erased, say. It clears the same columns the sweep would and logs `entries.private_deleted` (`{count, by, reason: "owner"}`): who and why, never what. Deleting an account does the same for each event it owns, with `reason: "account deleted"`. The sweep itself logs nothing. Verifiers ignore the record; the draws verify from the kept IDs and private hashes as before. Importing the list again (before the freeze) brings the columns back, as after the sweep.

The public record shows an early deletion of the frozen list's columns under the entry list, dated in the event's time zone, with its cause: "the organiser deleted names and private columns", or "the organiser closed their account, so names and private columns were deleted", and that every draw still checks. A deletion before the freeze was of an earlier list and isn't shown; nor is the sweep's, which logs nothing. On the Entries tab, the dialog says how many entries lose their names, a note above the table confirms it, and the table then has no Name column and searches by ID. Operators see that only the owner can delete early.

**A public ID that looks personal.** The ID column is published. When the chosen column's header looks like a name, email, phone, address or birth date, or its preview values hold an email address or a phone number, the columns step warns and suggests numbering the rows instead (`GB-0001`…). It doesn't block.

## Large lists

Lists go up to 20,000 entries on one small instance, so heavy work stays off the event loop and isn't repeated:

- **Replays are kept.** Each event's draw log, replayed so far, is kept in memory (the 8 most recent events) and extended with new events, so a round read whose log hasn't changed replays nothing and a draw replays one step. A kept replay is used only when its events are a prefix of the log being replayed, so it can be stale but never wrong. After a restart, the first read replays from scratch.
- **CPU work runs off the event loop.** Reading and hashing an upload and the freeze's Merkle root run in one worker process, started with the app (about 45 MB): parsing is Python-bound and would hold the GIL in a thread, so the event loop would wait for it after every database round trip. Replays, from scratch or a step on a kept one, run in a thread: the draw engine is Rust and releases the GIL while it hashes and replays. Entries are stored with `COPY`, not an ORM insert.
- **Excel:** a workbook is read in one pass unless it holds formulas, which need a second pass to catch formulas without a saved result.
- **Benchmark:** `just benchmark` runs imports, the freeze and a round of 50 batches at 5,000 and 20,000 entries.
