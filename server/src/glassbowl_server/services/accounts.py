"""Deleting an account, at its holder's request (the GDPR right to erasure)."""

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from glassbowl_draw.canonical import CanonicalValue
from glassbowl_server.clock import Clock
from glassbowl_server.errors import InvalidInputError
from glassbowl_server.live.publication import EVENT_CLOSED
from glassbowl_server.models import Role
from glassbowl_server.repositories.accounts import AccountRepository, SignInTokenRepository
from glassbowl_server.repositories.entries import EntryRepository
from glassbowl_server.repositories.event_rows import lock_event
from glassbowl_server.services.auth import normalise_email
from glassbowl_server.services.entries import DELETED_WITH_ACCOUNT, delete_private_columns
from glassbowl_server.services.events import EventService


class AccountService:
    def __init__(self, session: AsyncSession, events: EventService, clock: Clock) -> None:
        self.session = session
        self.events = events
        self.clock = clock
        self.accounts = AccountRepository(session)
        self.sign_ins = SignInTokenRepository(session)

    async def delete(self, confirm_email: str) -> None:
        """Delete the signed-in account, all in one transaction. The holder confirms by typing
        their email address, so a stray request can't do it.

        - Each event it owns keeps its public record (the audit log can't change, and holds
          account IDs, never emails) but loses its private columns and its operators: it stays
          only as a record anyone can check, with no one to run it. Its closure is logged last
          (``event.closed``), which publishes any results a live-off round held back. Operators
          who were only ever invited (never signed in, on no other event) are deleted with it.
        - Each event it operates logs its leaving (``member.removed``), which ends its streams.
        - Its sign-in links, sessions and memberships go, then the account itself.
        """
        account = self.events.account
        if normalise_email(confirm_email) != account.email:
            raise InvalidInputError("type the email address you sign in with to confirm")
        # The account first, then events: the order a freeze locks them in.
        await self.accounts.lock(account.id)
        views = await self.events.list_mine()
        retired: set[uuid.UUID] = set()
        for event_id in sorted(v.event.id for v in views if v.role == Role.OWNER):
            # In ID order, so two deletions never wait on each other.
            retired |= await self._retire(event_id)
        for event_id in sorted(v.event.id for v in views if v.role == Role.OPERATOR):
            await self.events.drop_operator(event_id, account.id)
        for operator in sorted(retired):
            email = await self.accounts.delete_unused_invite(operator)
            if email is not None:
                await self.sign_ins.remove_for(email)
        await self.sign_ins.remove_for(account.email)
        await self.accounts.delete(account.id)
        await self.session.commit()

    async def _retire(self, event_id: uuid.UUID) -> set[uuid.UUID]:
        """Leave an owned event as a public record only: no private columns, no operators, and
        its closure logged. Returns the operators it removed."""
        event = await lock_event(self.session, event_id)
        if (
            event.private_deleted_at is None
            and await EntryRepository(self.session, event_id).count()
        ):
            await delete_private_columns(
                self.session, self.events, event_id, self.clock(), DELETED_WITH_ACCOUNT
            )
        removed: set[uuid.UUID] = set()
        for member in await self.events.members(event_id):
            if member.role == Role.OPERATOR and await self.events.drop_operator(
                event_id, member.account_id
            ):
                removed.add(member.account_id)
        payload: dict[str, CanonicalValue] = {
            "by": self.events.actor_id,
            "reason": DELETED_WITH_ACCOUNT,
        }
        await self.events.audit(event_id).append(EVENT_CLOSED, payload, self.clock())
        return removed
