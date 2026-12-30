"""Database engine, sessions and the declarative base for models."""

import uuid
from collections.abc import AsyncIterator, Callable
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy import MetaData, event
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase, Session

# Explicit constraint names, so Alembic migrations name things the same on every database.
NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


def create_engine(url: str) -> AsyncEngine:
    return create_async_engine(url, pool_pre_ping=True)


type AfterLogged = Callable[[uuid.UUID], None]
"""Called with each event whose audit log a transaction appended to, once it commits."""

_AFTER_LOGGED = "glassbowl.after_logged"
_LOGGED = "glassbowl.logged"


class AppSession(Session):
    """The app's sessions: they remember which events' logs they appended to, so in-memory
    caches of those events can be dropped once the transaction commits."""


def note_logged(session: AsyncSession, event_id: uuid.UUID) -> None:
    """Mark the event's log as changed by this session's transaction."""
    session.info.setdefault(_LOGGED, set()).add(event_id)


@event.listens_for(AppSession, "after_commit")
def _run_after_logged(session: Session) -> None:
    if session.in_nested_transaction():  # a savepoint released: the real commit comes later
        return
    logged: set[uuid.UUID] = session.info.pop(_LOGGED, set())
    after_logged: AfterLogged | None = session.info.get(_AFTER_LOGGED)
    if after_logged is not None:
        for event_id in logged:
            after_logged(event_id)


@event.listens_for(AppSession, "after_rollback")
def _drop_logged(session: Session) -> None:
    if session.in_nested_transaction():  # only the savepoint rolled back; keep the outer notes
        return
    session.info.pop(_LOGGED, None)


def create_sessionmaker(
    engine: AsyncEngine, after_logged: AfterLogged | None = None
) -> async_sessionmaker[AsyncSession]:
    """``after_logged`` runs in this process only, which is enough while the API is a single
    uvicorn process (server/Dockerfile). It runs after a commit that already succeeded, so it
    must not raise: keep it to in-memory bookkeeping."""
    return async_sessionmaker(
        engine,
        expire_on_commit=False,
        sync_session_class=AppSession,
        info={_AFTER_LOGGED: after_logged},
    )


async def get_session(request: Request) -> AsyncIterator[AsyncSession]:
    """One session per request, from the sessionmaker the app's lifespan created. A request that
    uses the database also pokes the retention sweep: it runs only while the app is in use."""
    retention = getattr(request.app.state, "retention", None)
    if retention is not None:
        retention.poke()
    sessionmaker: async_sessionmaker[AsyncSession] = request.app.state.sessionmaker
    async with sessionmaker() as session:
        yield session


SessionDep = Annotated[AsyncSession, Depends(get_session)]
