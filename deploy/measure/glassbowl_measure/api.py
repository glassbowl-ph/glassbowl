"""Talking to the API as the web app does: the session cookie and the ``X-Glassbowl-Client``
header. The session comes only from an environment variable, never an argument (arguments land
in shell history and process lists), and nothing here prints it."""

import os
from typing import Any

import httpx2

DEFAULT_BASE_URL = "https://api.glassbowl.app"
SESSION_VARIABLE = "GB_MEASURE_SESSION"
"""The environment variable holding a ``glassbowl_session`` cookie's value."""
SESSION_COOKIE = "glassbowl_session"  # glassbowl_server/api/deps.py
CLIENT_HEADER = {"X-Glassbowl-Client": "measure"}  # glassbowl_server/api/csrf.py
USER_AGENT = {"User-Agent": "glassbowl-measure"}


class MeasureError(Exception):
    """A step failed; the message says which and why, without secrets."""


def base_url(value: str) -> str:
    return value.rstrip("/")


def public_client(url: str, **options: Any) -> httpx2.AsyncClient:
    """A client for public routes: no cookie, nothing to leak."""
    return httpx2.AsyncClient(base_url=base_url(url), headers=USER_AGENT, **options)


def session_from_environment() -> str:
    value = os.environ.get(SESSION_VARIABLE, "").strip()
    if not value:
        raise MeasureError(
            f"set {SESSION_VARIABLE} to the value of your {SESSION_COOKIE} cookie (from the "
            "browser's developer tools, signed in to the app); it's never taken as an argument"
        )
    return value


def signed_in_client(url: str, session: str, **options: Any) -> httpx2.AsyncClient:
    return httpx2.AsyncClient(
        base_url=base_url(url),
        headers={**USER_AGENT, **CLIENT_HEADER},
        cookies={SESSION_COOKIE: session},
        **options,
    )


def check(response: httpx2.Response, step: str) -> Any:
    """The response's JSON, or a ``MeasureError`` naming the step and the API's error code."""
    if response.is_success:
        return response.json() if response.content else None
    try:
        error = response.json()["error"]
        reason = f"{error['code']}: {error['message']}"
    except (ValueError, KeyError, TypeError):
        reason = response.reason_phrase
    raise MeasureError(f"{step} failed with {response.status_code} ({reason})")
