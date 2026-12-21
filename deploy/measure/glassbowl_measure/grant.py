"""Grant: put an event on a plan without a payment, for measuring sizes no plan sells (the
20,000-entry event day in #28) or a test event on the Event Pass. Owner only: it connects to
Postgres as the schema owner, which only the operator of the deployment holds; nothing in the
API can do it.

It changes the plan through ``PlanService.change``, as the payment webhook does, so the change
is checked the same way (only before the freeze; a custom plan's limit within 1 to 20,000) and
logged in the event's audit chain as ``plan.changed``. Nothing is hidden from verifiers.

The owner's URL comes only from ``GB_MEASURE_OWNER_DATABASE_URL`` (never an argument, never
printed). Neon's connection string can be pasted as the console gives it: see ``asyncpg_url``.

    GB_MEASURE_OWNER_DATABASE_URL=… just measure-grant --event <id> --entries 20000
"""

import argparse
import asyncio
import os
import sys
import uuid
from dataclasses import dataclass
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy.exc import SQLAlchemyError

from glassbowl_measure.api import MeasureError
from glassbowl_server.clock import system_clock
from glassbowl_server.db import create_engine, create_sessionmaker
from glassbowl_server.errors import DomainError
from glassbowl_server.models import Event, Plan
from glassbowl_server.rules.plans import PASS_ENTRIES
from glassbowl_server.services.plans import PlanService

OWNER_URL_VARIABLE = "GB_MEASURE_OWNER_DATABASE_URL"
"""The environment variable holding the schema owner's Postgres URL (Neon's direct endpoint)."""
POSTGRES_SCHEMES = frozenset({"postgres", "postgresql", "postgresql+asyncpg"})


def asyncpg_url(url: str) -> str:
    """``url`` as SQLAlchemy's asyncpg driver takes it. Neon's console gives
    ``postgresql://…?sslmode=require&channel_binding=require``; asyncpg spells the first
    ``ssl=require`` and refuses the second, so it's dropped (TLS stays required)."""
    parts = urlsplit(url.strip())
    if parts.scheme not in POSTGRES_SCHEMES:
        raise MeasureError(f"{OWNER_URL_VARIABLE} must be a postgresql:// URL")
    query = []
    for key, value in parse_qsl(parts.query):
        if key == "channel_binding":
            continue
        query.append(("ssl" if key == "sslmode" else key, value))
    return urlunsplit(parts._replace(scheme="postgresql+asyncpg", query=urlencode(query)))


def owner_url_from_environment() -> str:
    value = os.environ.get(OWNER_URL_VARIABLE, "").strip()
    if not value:
        raise MeasureError(
            f"set {OWNER_URL_VARIABLE} to the schema owner's URL (Neon's direct endpoint, not "
            "the pooler); it's never taken as an argument"
        )
    return asyncpg_url(value)


@dataclass(frozen=True)
class Grant:
    plan: Plan
    entry_limit: int | None

    @classmethod
    def for_entries(cls, entries: int) -> "Grant":
        """The Event Pass up to its 3,000 entries; a custom plan of exactly ``entries`` above."""
        if entries <= PASS_ENTRIES:
            return cls(Plan.PASS, None)
        return cls(Plan.CUSTOM, entries)

    def describe(self) -> str:
        if self.entry_limit is None:
            return self.plan.value
        return f"{self.plan.value} ({self.entry_limit:,} entries)"


def describe(event: Event) -> str:
    return Grant(event.plan, event.entry_limit).describe()


async def grant(url: str, event_id: uuid.UUID, wanted: Grant, *, confirmed: bool) -> str:
    """Change the event's plan to ``wanted`` after showing what will change; returns a line
    saying what was done."""
    engine = create_engine(url)
    try:
        async with create_sessionmaker(engine)() as session:
            event = await session.get(Event, event_id)
            if event is None:
                raise MeasureError(f"no event {event_id}")
            print(f"Event {event_id}: {event.name!r}, now {describe(event)}", file=sys.stderr)
            if not confirmed and not _confirm(f"Change it to {wanted.describe()}?"):
                raise MeasureError("nothing changed")
            changed = await PlanService(session, system_clock).change(
                event_id, wanted.plan, wanted.entry_limit
            )
            return f"Event {event_id} is on {describe(changed)}; logged as plan.changed"
    finally:
        await engine.dispose()


def _confirm(question: str) -> bool:
    return input(f"{question} [y/N] ").strip().lower() in {"y", "yes"}


def arguments(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument("--event", type=uuid.UUID, required=True, help="the event, not frozen")
    parser.add_argument(
        "--entries",
        type=int,
        required=True,
        help="entries to allow: the Event Pass up to 3,000, a custom plan above (up to 20,000)",
    )
    parser.add_argument("--yes", action="store_true", help="don't ask before changing it")
    args = parser.parse_args(argv)
    if args.entries < 1:
        parser.error("--entries must be at least 1")
    return args


def main(argv: list[str] | None = None) -> int:
    args = arguments(argv)
    try:
        url = owner_url_from_environment()
        done = asyncio.run(
            grant(url, args.event, Grant.for_entries(args.entries), confirmed=args.yes)
        )
    except (MeasureError, DomainError, SQLAlchemyError, OSError) as error:
        # SQLAlchemy's messages can quote the URL without its password; never the password.
        print(f"error: {error}", file=sys.stderr)
        return 1
    print(done)
    return 0


if __name__ == "__main__":
    sys.exit(main())
