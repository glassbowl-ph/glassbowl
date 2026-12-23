"""An event's logo: the owner uploads or removes it; anyone can load it."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, File, Response, UploadFile, status
from pydantic import BaseModel

from glassbowl_server.api.deps import EventServiceDep
from glassbowl_server.api.live import FOREVER
from glassbowl_server.db import SessionDep
from glassbowl_server.rules import logos
from glassbowl_server.services.live import PUBLIC_PREFIX
from glassbowl_server.services.logos import LogoService, public_logo

router = APIRouter(tags=["logos"])

LOGO_CSP = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; sandbox"
"""Opened on its own, an SVG logo can't run, load anything or be framed."""


def get_logo_service(session: SessionDep, events: EventServiceDep) -> LogoService:
    return LogoService(session, events)


LogoServiceDep = Annotated[LogoService, Depends(get_logo_service)]


class LogoOut(BaseModel):
    url: str
    """Where the presenter window loads it, relative to the API."""


@router.put("/events/{event_id}/logo")
async def upload_logo(
    event_id: uuid.UUID, file: Annotated[UploadFile, File()], service: LogoServiceDep
) -> LogoOut:
    data = await file.read(logos.MAX_BYTES + 1)  # one more, to tell "too big"
    return LogoOut(url=await service.upload(event_id, data))


@router.delete("/events/{event_id}/logo", status_code=status.HTTP_204_NO_CONTENT)
async def remove_logo(event_id: uuid.UUID, service: LogoServiceDep) -> None:
    await service.remove(event_id)


# HEAD too, with the same headers: link checkers and caches ask before they fetch.
@router.api_route(f"{PUBLIC_PREFIX}/{{event_id}}/logo/{{digest}}", methods=["GET", "HEAD"])
async def logo(event_id: uuid.UUID, digest: str, session: SessionDep) -> Response:
    found = await public_logo(session, event_id, digest)
    svg = found.content_type == logos.SVG
    headers = {
        "Cache-Control": FOREVER,
        "Content-Security-Policy": LOGO_CSP,
        "X-Content-Type-Options": "nosniff",
        # <img> ignores this; a browser opening the URL itself downloads the file instead.
        "Content-Disposition": f'attachment; filename="logo.{"svg" if svg else "png"}"',
    }
    media_type = f"{logos.SVG}; charset=utf-8" if svg else found.content_type
    return Response(found.data, media_type=media_type, headers=headers)
