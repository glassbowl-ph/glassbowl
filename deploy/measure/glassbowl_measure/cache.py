"""Cache check: requests the public version endpoint and immutable public answers twice each and
reports what Cloudflare did (``cf-cache-status``, ``Age``) with the origin's ``Cache-Control``.

    just measure-cache --event <id> [--base-url https://api.glassbowl.app]
"""

import argparse
import asyncio
import sys
import uuid

import httpx2

from glassbowl_measure.api import DEFAULT_BASE_URL, MeasureError, check, public_client
from glassbowl_measure.report import CacheRow, cache_report, s_maxage

PAUSE = 2.0
"""Seconds between the two tries: longer than a 1 s ``s-maxage``, had one been sent."""
CACHED_FOR_GOOD = ("index (immutable)", "result (immutable)")
SECOND_TRY = 2


async def _try(client: httpx2.AsyncClient, what: str, path: str, attempt: int) -> CacheRow:
    response = await client.get(path)
    return CacheRow(
        what=what,
        attempt=attempt,
        status=response.status_code,
        cf_cache_status=response.headers.get("cf-cache-status"),
        age=response.headers.get("age"),
        cache_control=response.headers.get("cache-control"),
    )


async def targets(client: httpx2.AsyncClient, event: uuid.UUID) -> list[tuple[str, str]]:
    """What to request: the version endpoint, the event summary, and the immutable index and
    latest result it points at (the result only once a batch is public)."""
    version_path = f"/public/events/{event}/version"
    found = [
        ("version", version_path),
        ("event summary", f"/public/events/{event}"),
    ]
    version = check(await client.get(version_path), "GET version")
    found.append(("index (immutable)", version["index"]))
    index = check(await client.get(version["index"]), "GET index")
    if index["batches"]:
        found.append(("result (immutable)", index["batches"][-1]["result"]))
    return found


def notes(rows: list[CacheRow]) -> list[str]:
    """What the rows say, in a sentence each."""
    said = []
    if not any(r.cf_cache_status for r in rows):
        said.append("No `cf-cache-status` at all: these requests didn't go through Cloudflare.")
    else:
        seconds = [r for r in rows if r.what in CACHED_FOR_GOOD and r.attempt == SECOND_TRY]
        said += [
            f"{row.what}: the second try wasn't a HIT ({row.cf_cache_status or 'no header'})."
            " Check the Cache Rule on `/public/` (docs/operations/deployment.md, step 4)."
            for row in seconds
            if (row.cf_cache_status or "").upper() != "HIT"
        ]
    version = next((r for r in rows if r.what == "version"), None)
    if version and s_maxage(version.cache_control) is None:
        said.append(
            "The version endpoint sends no `s-maxage` (it says `no-cache`), so Cloudflare passes "
            "every poll to the API: the 1 s `s-maxage` question in #28 doesn't arise unless the "
            "origin starts sending one."
        )
    return said


async def run(args: argparse.Namespace) -> str:
    async with public_client(args.base_url, timeout=30.0) as client:
        found = await targets(client, args.event)
        rows = [await _try(client, what, path, 1) for what, path in found]
        await asyncio.sleep(PAUSE)
        rows += [await _try(client, what, path, 2) for what, path in found]
    rows.sort(key=lambda r: ([w for w, _ in found].index(r.what), r.attempt))
    lines = [f"**Cache check** against `{args.base_url}`:", "", cache_report(rows)]
    if said := notes(rows):
        lines += ["", *(f"- {note}" for note in said)]
    if not any(what == "result (immutable)" for what, _ in found):
        lines += ["", "No batch is public yet, so no immutable result was checked."]
    return "\n".join(lines)


def arguments(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="the API's base URL")
    parser.add_argument("--event", type=uuid.UUID, required=True, help="the event's ID")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = arguments(argv)
    try:
        print(asyncio.run(run(args)))
    except (MeasureError, httpx2.HTTPError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
