"""Postgres URLs for the scripts that connect to the database directly (grant, replay). A URL
comes only from an environment variable, never an argument (arguments land in shell history and
process lists), and nothing here prints it."""

import os
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from glassbowl_measure.api import MeasureError

POSTGRES_SCHEMES = frozenset({"postgres", "postgresql", "postgresql+asyncpg"})


def asyncpg_url(url: str, variable: str) -> str:
    """``url`` as SQLAlchemy's asyncpg driver takes it. Neon's console gives
    ``postgresql://…?sslmode=require&channel_binding=require``; asyncpg spells the first
    ``ssl=require`` and refuses the second, so it's dropped (TLS stays required). ``variable``
    names where the URL came from, for the error."""
    parts = urlsplit(url.strip())
    if parts.scheme not in POSTGRES_SCHEMES:
        raise MeasureError(f"{variable} must be a postgresql:// URL")
    query = []
    for key, value in parse_qsl(parts.query):
        if key == "channel_binding":
            continue
        query.append(("ssl" if key == "sslmode" else key, value))
    return urlunsplit(parts._replace(scheme="postgresql+asyncpg", query=urlencode(query)))


def url_from_environment(variable: str, which: str) -> str:
    """The asyncpg URL in ``variable``; ``which`` says whose URL it should be, for the error."""
    value = os.environ.get(variable, "").strip()
    if not value:
        raise MeasureError(f"set {variable} to {which}; it's never taken as an argument")
    return asyncpg_url(value, variable)
