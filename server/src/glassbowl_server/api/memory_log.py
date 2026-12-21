"""A memory line in the log after every request that changes something (an import, the freeze, a
draw), named by its route, never its IDs. Reads (``GET``, the live view's polling above all) log
nothing, so the log stays readable during a draw. See ``memory.py``."""

from collections.abc import Awaitable, Callable

from fastapi import Request, Response
from starlette.routing import Route

from glassbowl_server.memory import log_memory

READS = frozenset({"GET", "HEAD", "OPTIONS"})


async def log_memory_after_changes(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    response = await call_next(request)
    if request.method not in READS:
        route = request.scope.get("route")
        path = route.path if isinstance(route, Route) else "an unrouted request"
        log_memory(f"{request.method} {path}")
    return response
