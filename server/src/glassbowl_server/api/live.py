"""Live updates: public, cacheable views for the projector and phones, and the console stream."""

import contextlib
import json
import uuid
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from fastapi.responses import RedirectResponse
from sse_starlette import EventSourceResponse, ServerSentEvent

from glassbowl_server.api.deps import EventServiceDep
from glassbowl_server.db import SessionDep
from glassbowl_server.services.bundle import BundleService, bundle_url
from glassbowl_server.services.events import MEMBER_REMOVED
from glassbowl_server.services.live import (
    PUBLIC_PREFIX,
    LiveService,
    index_url,
    stream_records,
)
from glassbowl_server.services.permissions import Action

router = APIRouter(tags=["live"])

FOREVER = "public, max-age=31536000, immutable"
"""For views that never change once they exist (Cloudflare keeps them for hours or more)."""
REVALIDATE = "no-cache"
"""For the version: clients may keep it but must check it each time, which the ETag makes cheap."""
PING_SECONDS = 15


def get_live_service(request: Request, session: SessionDep) -> LiveService:
    state = request.app.state
    return LiveService(session, state.versions, state.results, state.replays)


LiveServiceDep = Annotated[LiveService, Depends(get_live_service)]


def get_bundle_service(request: Request, session: SessionDep) -> BundleService:
    return BundleService(session, request.app.state.bundles, request.app.state.replays)


BundleServiceDep = Annotated[BundleService, Depends(get_bundle_service)]


def _etag_matches(if_none_match: str | None, etag: str) -> bool:
    if not if_none_match:
        return False
    tags = {t.strip().removeprefix("W/") for t in if_none_match.split(",")}
    return etag in tags or "*" in tags


BRIEFLY = "public, max-age=60"
"""For the event's details, which rarely change: each browser asks at most once a minute. A
Cloudflare cache rule for ``/public/*`` would make a whole crowd cost one query a minute; without
one, it's one per phone that opens the page, never on a timer."""


@router.get(f"{PUBLIC_PREFIX}/{{event_id}}")
async def about(event_id: uuid.UUID, live: LiveServiceDep) -> Response:
    """The event's public details: name, day, organiser, the frozen list's size and
    fingerprint, when and why its names were deleted early (``privateDeleted``), whether it's
    closed (``closed``: it has no owner), and whether its closure was logged (``released``: its
    live-off rounds hold nothing back). No labels or private columns."""
    body = json.dumps(await live.about(event_id))
    return Response(body, media_type="application/json", headers={"Cache-Control": BRIEFLY})


@router.get(f"{PUBLIC_PREFIX}/{{event_id}}/entries")
async def entries(event_id: uuid.UUID, bundles: BundleServiceDep) -> Response:
    """The frozen entry list: public IDs with their hashes, never names. Never changes."""
    body = await bundles.entries(event_id)
    return Response(body, media_type="application/json", headers={"Cache-Control": FOREVER})


@router.get(f"{PUBLIC_PREFIX}/{{event_id}}/version")
async def version(
    event_id: uuid.UUID,
    live: LiveServiceDep,
    if_none_match: Annotated[str | None, Header()] = None,
) -> Response:
    """The event's public version: poll it every second or two. 304 while it hasn't moved."""
    current = await live.version(event_id)
    etag = f'"{current}"'
    headers = {"ETag": etag, "Cache-Control": REVALIDATE}
    if _etag_matches(if_none_match, etag):
        return Response(status_code=304, headers=headers)
    body = json.dumps({"version": current, "index": index_url(event_id, current)})
    return Response(body, media_type="application/json", headers=headers)


@router.get(f"{PUBLIC_PREFIX}/{{event_id}}/versions/{{number}}")
async def index(event_id: uuid.UUID, number: int, live: LiveServiceDep) -> Response:
    """Rounds and each batch's latest result URL, as of version ``number``. Never changes."""
    body = await live.index(event_id, number)
    return Response(body, media_type="application/json", headers={"Cache-Control": FOREVER})


@router.get(f"{PUBLIC_PREFIX}/{{event_id}}/results/{{seq}}")
async def result(event_id: uuid.UUID, seq: int, live: LiveServiceDep) -> Response:
    """A batch as of one draw record: commitment, beacon, winners. Never changes."""
    body = await live.result(event_id, seq)
    return Response(body, media_type="application/json", headers={"Cache-Control": FOREVER})


@router.get(f"{PUBLIC_PREFIX}/{{event_id}}/bundle")
async def latest_bundle(event_id: uuid.UUID, bundles: BundleServiceDep) -> RedirectResponse:
    """Redirects to the newest audit bundle, which then never changes."""
    url = bundle_url(event_id, await bundles.latest(event_id))
    return RedirectResponse(url, status_code=307, headers={"Cache-Control": REVALIDATE})


@router.get(f"{PUBLIC_PREFIX}/{{event_id}}/bundles/{{upto}}")
async def bundle(event_id: uuid.UUID, upto: int, bundles: BundleServiceDep) -> Response:
    """Everything needed to verify the event's draws offline, up to audit record ``upto``:
    the frozen list (IDs and hashes), draw events, batches with beacons, and the audit chain."""
    body = await bundles.bundle(event_id, upto)
    headers = {
        "Cache-Control": FOREVER,
        "Content-Disposition": f'inline; filename="glassbowl-{event_id}-{upto}.json"',
    }
    return Response(body, media_type="application/json", headers=headers)


@router.get("/events/{event_id}/stream")
async def stream(  # noqa: PLR0913, PLR0917 - FastAPI binds path, query, header, dependencies
    event_id: uuid.UUID,
    request: Request,
    events: EventServiceDep,
    session: SessionDep,
    after: Annotated[int | None, Query(ge=0)] = None,
    last_event_id: Annotated[int | None, Header()] = None,
) -> EventSourceResponse:
    """The event's audit records as they're committed, for the operator console. Each SSE
    message's id is the record's seq. Open it with ``?after=<seq>`` (the head the console loaded
    its state at) so nothing committed in between is missed; a reconnecting browser sends
    ``Last-Event-ID``, which wins.

    Access is checked when the stream opens. An operator's stream ends after the record that
    removes them, so their browser reconnects and gets 404."""
    await events.authorize(event_id, Action.VIEW)
    # The request's session would otherwise stay checked out, idle in a transaction, for as long
    # as the stream is open; the stream reads with short sessions of its own.
    await session.close()
    app = request.app
    start = last_event_id if last_event_id is not None else after
    viewer = str(events.account.id)

    async def messages() -> AsyncIterator[ServerSentEvent]:
        records = stream_records(app.state.sessionmaker, app.state.broker, event_id, start)
        # Closed at once when the stream ends early, so it unsubscribes (and the broker drops an
        # unused LISTEN connection) without waiting for garbage collection.
        async with contextlib.aclosing(records):
            async for record in records:
                data = {
                    "seq": record.seq,
                    "type": record.type,
                    "at": record.at.isoformat(),
                    "payload": record.payload,
                }
                yield ServerSentEvent(json.dumps(data), id=str(record.seq), event=record.type)
                if record.type == MEMBER_REMOVED and record.payload.get("account") == viewer:
                    return

    return EventSourceResponse(messages(), ping=PING_SECONDS)
