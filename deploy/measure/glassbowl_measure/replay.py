"""Replay check: re-run every frozen event's draws in production on both engines, the Rust core
(``glassbowl_draw``) and the Python reference (``glassbowl_draw._reference``), before the
server's engine changes (#106). For each event it checks:

- **chain**: the audit chain verifies (``verify_chain``, whose hashing now runs on Rust);
- **engines**: both engines replay the draw log to the same batches, or refuse it at the same
  event with the same code;
- **logged hashes**: each batch's commitment hash equals the ``commitmentHash`` its
  ``draw.commit`` record logged when it was drawn.

It prints a markdown table for the issue and exits 1 on any difference. It reads entry IDs and
hashes only, never private columns, and shows event IDs by an 8-character prefix, as the issue
is public.

It connects read-only: the URL comes only from ``GB_MEASURE_READONLY_DATABASE_URL`` (never an
argument, never printed), every transaction is opened read-only, and it refuses to run unless
Postgres confirms that. Give it a role that can only SELECT (docs/deployment.md).

    GB_MEASURE_READONLY_DATABASE_URL=… just measure-replay
"""

import argparse
import asyncio
import sys
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Protocol

from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from glassbowl_draw import raffle
from glassbowl_draw._reference import raffle as reference
from glassbowl_measure.api import MeasureError
from glassbowl_measure.database import url_from_environment
from glassbowl_server.audit.chain import AuditRecord, ChainBrokenError, verify_chain
from glassbowl_server.db import create_sessionmaker
from glassbowl_server.draws.log import draw_events
from glassbowl_server.models import Entry, Event
from glassbowl_server.repositories.audit import AuditRepository

READONLY_URL_VARIABLE = "GB_MEASURE_READONLY_DATABASE_URL"
"""The environment variable holding a read-only role's Postgres URL."""
READ_ONLY = {"default_transaction_read_only": "on"}
SHOWN_ID = 8
COMMIT_TYPE = "draw.commit"


@dataclass(frozen=True)
class EventCheck:
    """One frozen event's result."""

    event_id: uuid.UUID
    entries: int
    draw_events: int
    batches: int
    chain: bool
    engines: bool
    logged_hashes: bool

    @property
    def identical(self) -> bool:
        return self.chain and self.engines and self.logged_hashes


type Outcome = list[dict[str, Any]] | tuple[str, int | None]


def replayed(
    engine: Any, event_id: uuid.UUID, entries: Sequence[raffle.Entry], events: list[Any]
) -> tuple[list[raffle.Batch], Outcome]:
    """The batches, and what is compared between engines: their JSON, or the refused event's
    code and index (the engines may word the message differently)."""
    try:
        batches = engine.replay_json(str(event_id), entries, events)
    except raffle.ReplayError as error:
        return [], (str(error.code), error.event_index)
    return batches, [b.to_json() for b in batches]


def check_event(
    event_id: uuid.UUID,
    rows: Sequence[tuple[str, str]],
    records: Sequence[AuditRecord],
    events: list[dict[str, Any]],
) -> EventCheck:
    """Compare one event's chain, engines and logged hashes. ``records`` is its whole audit
    chain, ``events`` the draw log in it (``draw_events``) and ``rows`` the list's ``(public_id,
    private_hash)`` pairs in order."""
    try:
        verify_chain(event_id, records)
        chain = True
    except ChainBrokenError:
        chain = False

    entries = [raffle.Entry(public_id, private_hash=hash_) for public_id, hash_ in rows]
    batches, rust = replayed(raffle, event_id, entries, events)
    _, python = replayed(reference, event_id, entries, events)
    logged = [r.payload.get("commitmentHash") for r in records if r.type == COMMIT_TYPE]
    hashes = [b.commitment_hash.hex() for b in batches]
    return EventCheck(
        event_id=event_id,
        entries=len(rows),
        draw_events=len(events),
        batches=len(batches),
        chain=chain,
        engines=rust == python,
        logged_hashes=isinstance(rust, list) and hashes == logged,
    )


def report(checks: Sequence[EventCheck]) -> str:
    """A markdown table, one row per event, then the totals."""

    def word(same: bool) -> str:
        return "identical" if same else "**different**"

    lines = [
        "| # | event | entries | draw events | batches | chain | engines | logged hashes |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for number, check in enumerate(checks, start=1):
        lines.append(
            f"| {number} | `{str(check.event_id)[:SHOWN_ID]}` | {check.entries:,} "
            f"| {check.draw_events:,} | {check.batches:,} | {word(check.chain)} "
            f"| {word(check.engines)} | {word(check.logged_hashes)} |"
        )
    different = sum(1 for check in checks if not check.identical)
    lines += [
        "",
        f"{len(checks)} frozen events, {sum(c.entries for c in checks):,} entries, "
        f"{sum(c.draw_events for c in checks):,} draw events, "
        f"{sum(c.batches for c in checks):,} batches: "
        + ("all identical." if not different else f"**{different} different**."),
    ]
    return "\n".join(lines)


class Statements(Protocol):
    async def execute(self, statement: Any) -> Any: ...
    async def scalar(self, statement: Any) -> Any: ...


async def require_read_only(session: Statements) -> None:
    """Make the transaction read-only, as its first statement, and refuse to go on unless
    Postgres confirms it. The setting asked for at connect isn't enough alone: Neon's pooler, and
    possibly its proxy, don't pass it on, so ``ALTER ROLE … SET default_transaction_read_only``
    (docs/deployment.md) is the other half."""
    await session.execute(text("SET TRANSACTION READ ONLY"))
    if await session.scalar(text("SHOW transaction_read_only")) != "on":
        raise MeasureError("the session isn't read-only: nothing was read")


async def frozen_events(session: AsyncSession) -> list[uuid.UUID]:
    query = select(Event.id).where(Event.frozen_at.is_not(None)).order_by(Event.frozen_at)
    return list(await session.scalars(query))


async def entry_hashes(session: AsyncSession, event_id: uuid.UUID) -> list[tuple[str, str]]:
    """The list's IDs and private hashes in order: the only entry columns read, so the role
    needs no others (docs/deployment.md)."""
    query = (
        select(Entry.public_id, Entry.private_hash)
        .where(Entry.event_id == event_id)
        .order_by(Entry.position)
    )
    return [(public_id, hash_) for public_id, hash_ in await session.execute(query)]


async def check_all(url: str) -> list[EventCheck]:
    engine = create_async_engine(url, connect_args={"server_settings": READ_ONLY})
    try:
        async with create_sessionmaker(engine)() as session:
            await require_read_only(session)
            checks = []
            for event_id in await frozen_events(session):
                audit = AuditRepository(session, event_id)
                rows = await entry_hashes(session, event_id)
                records = await audit.records()
                events = await draw_events(audit)
                checks.append(check_event(event_id, rows, records, events))
            await session.rollback()
            return checks
    finally:
        await engine.dispose()


def main(argv: list[str] | None = None) -> int:
    argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None).parse_args(
        argv
    )
    try:
        url = url_from_environment(READONLY_URL_VARIABLE, "a read-only role's URL")
        checks = asyncio.run(check_all(url))
    except (MeasureError, SQLAlchemyError, OSError) as error:
        # SQLAlchemy's messages can quote the URL without its password; never the password.
        print(f"error: {error}", file=sys.stderr)
        return 1
    print(report(checks))
    return 0 if all(check.identical for check in checks) else 1


if __name__ == "__main__":
    sys.exit(main())
