"""Rounds and drawing batches: everything up to the commitment. ``draws/resolver.py`` reveals."""

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal

from sqlalchemy.ext.asyncio import AsyncSession

from glassbowl_draw.canonical import CanonicalValue
from glassbowl_draw.drand import PERIOD_SECONDS, DrandError, round_at, round_time
from glassbowl_draw.raffle import (
    Batch,
    BatchStatus,
    Commit,
    ErrorCode,
    Event,
    PriorWinners,
    Redraw,
    ReplayError,
    Void,
)
from glassbowl_server.clock import Clock
from glassbowl_server.config import Settings
from glassbowl_server.draws.beacons import BeaconSource
from glassbowl_server.draws.log import committed_round, draw_events, event_json
from glassbowl_server.draws.replays import Replays
from glassbowl_server.errors import (
    AlreadyVoidedError,
    AlternatesExhaustedError,
    BatchAlreadyDrawnError,
    BatchNotRevealedError,
    BeaconDueError,
    BeaconLeadTooShortError,
    BeaconRoundAlreadyPastError,
    BeaconUnavailableError,
    ConflictError,
    DrawRuleError,
    InvalidInputError,
    NotFoundError,
    RoundClosedError,
    VoidedBatchError,
)
from glassbowl_server.models import PendingBatch, Round
from glassbowl_server.repositories.draws import PendingBatchRepository, RoundRepository
from glassbowl_server.repositories.entries import EntryRepository
from glassbowl_server.repositories.events import EventView
from glassbowl_server.rules import plans
from glassbowl_server.rules.rounds import RoundSize, Shortfall, check_change, check_first_batch
from glassbowl_server.services.events import EventService
from glassbowl_server.services.permissions import Action

RevealMode = Literal["batch", "one"]
"""How the presenter shows a batch: whole (up to 10 a screen) or one winner at a time."""


@dataclass(frozen=True)
class RoundSettings:
    prize: str
    winners: int
    batch_size: int
    alternates: int
    prior_winners: PriorWinners
    live_view: bool
    reveal_mode: RevealMode = "batch"
    """Presenting only, so not in ``audit_payload``: it doesn't change who wins."""

    def audit_payload(self, number: int) -> dict[str, CanonicalValue]:
        return {
            "round": number,
            "prize": self.prize,
            "winners": self.winners,
            "batchSize": self.batch_size,
            "alternates": self.alternates,
            "priorWinners": str(self.prior_winners),
            "liveView": self.live_view,
        }


@dataclass(frozen=True)
class RoundState:
    round: Round
    batches: list[Batch]
    """This round's batches, voided ones included, in commit order."""
    drawn: int
    """Winners drawn so far in batches that count."""
    labels: dict[str, str]
    """Display label for each entry ID that appears in ``batches``."""
    eligible: int = 0
    """How many entries the round's next batch would draw from."""


@dataclass(frozen=True)
class _Draws:
    """An event's draws as they stand, read under its lock."""

    round: Round
    logged: list[dict[str, Any]]
    batches: list[Batch]

    def batch(self, number: int, batch: int) -> Batch:
        """The batch that counts for (round, batch), else its latest voided commitment."""
        matches = [b for b in self.batches if (b.round, b.batch) == (number, batch)]
        if not matches:
            raise NotFoundError(f"round {number} has no batch {batch}")
        counting = [b for b in matches if b.counts]
        return (counting or matches)[-1]

    def counting(self) -> list[Batch]:
        return [b for b in self.batches if b.counts]


def _due_at(beacon_round: int) -> datetime:
    return datetime.fromtimestamp(round_time(beacon_round), UTC)


def _drawn(batches: list[Batch], number: int) -> int:
    return sum(len(b.winners) for b in batches if b.round == number and b.counts)


def _drawn_from_log(logged: list[dict[str, Any]]) -> dict[int, int] | None:
    """Winners per round from the draw log, without replaying it, or ``None`` while a batch
    waits for its beacon. A revealed batch always has exactly its batch size in winners (the
    engine refuses a batch bigger than its pool, and redraws swap winners one for one), so
    each round's count is the sizes of its revealed batches that weren't voided since."""
    sizes: dict[tuple[int, int], int] = {}
    state: dict[tuple[int, int], str] = {}
    for event in logged:
        key = (event["round"], event["batch"])
        match event["type"]:
            case "commit":
                sizes[key] = event["batchSize"]
                state[key] = "pending"
            case "reveal":
                state[key] = "revealed"
            case "void":
                state[key] = "void"
    if "pending" in state.values():
        return None
    drawn: dict[int, int] = {}
    for (number, batch), now in state.items():
        if now == "revealed":
            drawn[number] = drawn.get(number, 0) + sizes[(number, batch)]
    return drawn


def _ineligible(batches: list[Batch], round_: Round) -> set[str]:
    """Entries the round's next batch leaves out, by the engine's pool rule (``_pool_for`` in
    ``glassbowl_draw.raffle``): this round's winners and replaced winners, plus earlier rounds'
    winners when the round leaves them out. Only for the count the console shows; the engine
    alone decides the pool that is drawn from."""
    number = round_.number
    left_out = PriorWinners(round_.prior_winners) is PriorWinners.EXCLUDE
    taken: set[str] = set()
    for b in batches:
        if not b.counts:
            continue
        if b.round == number:
            taken.update(b.winners)
            taken.update(r.entry_id for r in b.replacements)
        elif b.round < number and left_out:
            taken.update(b.winners)
    return taken


def _voidable_redraws(batches: list[Batch]) -> int | None:
    """The latest batch's number when it had winners redrawn: voiding it puts those entries,
    and its winners, back in the round's pool."""
    latest = batches[-1] if batches else None
    if latest is None or not latest.counts or not latest.replacements:
        return None
    return latest.batch


def _draw_refusal(error: ReplayError, shortfall: Shortfall | None = None) -> DrawRuleError:
    """The engine's refusal for people, its code kept in ``details["rule"]``: a pool too small
    for the next batch in words, when the caller knows the numbers, else the engine's sentence."""
    details = {"rule": str(error.code)}
    if error.code is ErrorCode.POOL_TOO_SMALL and shortfall is not None:
        return DrawRuleError(shortfall.message, details)
    return DrawRuleError(error.message, details)


def _shown(batches: list[Batch]) -> set[str]:
    return {i for b in batches for i in [*b.sequence, *b.winners]}


@dataclass(frozen=True)
class DrawCheck:
    """Whether this server can reach drand right now, for the console's pre-draw check."""

    latest_round: int | None
    """The newest round drand has published, or ``None`` if it couldn't be reached."""

    @property
    def latest_at(self) -> datetime | None:
        return None if self.latest_round is None else _due_at(self.latest_round)


@dataclass(frozen=True)
class Drand:
    """drand as the draw service needs it: where beacons come from, and who to tell that a batch
    is waiting for one (the resolver, which is otherwise idle)."""

    beacons: BeaconSource
    on_commit: Callable[[], None]


class DrawService:
    def __init__(  # noqa: PLR0913, PLR0917 - its collaborators, all injected
        self,
        session: AsyncSession,
        events: EventService,
        clock: Clock,
        settings: Settings,
        drand: Drand,
        replays: Replays,
    ) -> None:
        self.session = session
        self.events = events
        self.clock = clock
        self.settings = settings
        self.drand = drand
        self.replays = replays
        self.pending = PendingBatchRepository(session)

    # --- rounds ---------------------------------------------------------------------------

    async def finished(self, view: EventView) -> bool:
        """Whether every round of an event the caller can see has all its winners drawn and
        revealed, with nothing waiting for a beacon: the events list shows it as finished. Read
        from the log alone, never a replay, so listing many events stays cheap."""
        event_id = view.event.id
        if view.event.frozen_at is None or view.round_count == 0:
            return False
        rounds = await RoundRepository(self.session, event_id).all()
        logged = await draw_events(self.events.audit(event_id))
        drawn = _drawn_from_log(logged)
        return drawn is not None and all(drawn.get(r.number, 0) >= r.winners for r in rounds)

    async def rounds(self, event_id: uuid.UUID) -> list[Round]:
        await self.events.authorize(event_id, Action.VIEW)
        return await RoundRepository(self.session, event_id).all()

    async def add_round(self, event_id: uuid.UUID, settings: RoundSettings) -> Round:
        view = await self.events.authorize_locked(event_id, Action.CONFIGURE_ROUNDS)
        rounds = RoundRepository(self.session, event_id)
        number = await rounds.next_number()
        plans.check_rounds(view.event, number)
        await self._check_round_sizes(view, number, settings)
        round_ = Round(event_id=event_id, number=number, **self._columns(settings))
        await rounds.add(round_)
        await self._log("round.configured", event_id, self._by(settings.audit_payload(number)))
        await self.session.commit()
        return round_

    async def update_round(
        self, event_id: uuid.UUID, number: int, settings: RoundSettings
    ) -> Round:
        """Change a round's settings; refused once its first batch is committed."""
        view = await self.events.authorize_locked(event_id, Action.CONFIGURE_ROUNDS)
        round_ = await self._round(event_id, number)
        events = await draw_events(self.events.audit(event_id))
        if any(e["type"] == "commit" and e["round"] == number for e in events):
            raise ConflictError(f"round {number} has started; its settings are fixed")
        await self._check_round_sizes(view, number, settings)
        columns = self._columns(settings)
        # Reveal mode isn't audited: changing only that adds no record.
        audited_change = any(
            getattr(round_, column) != value
            for column, value in columns.items()
            if column != "reveal_mode"
        )
        for column, value in columns.items():
            setattr(round_, column, value)
        if audited_change:
            await self._log("round.configured", event_id, self._by(settings.audit_payload(number)))
        await self.session.commit()
        return round_

    async def _check_round_sizes(
        self, view: EventView, number: int, settings: RoundSettings
    ) -> None:
        """Once the list is frozen, refuse saving round ``number`` with ``settings`` if it, or
        a round it changes the pool of, asks for more winners than it can draw (``rules.rounds``).
        Before the freeze the list can still change; the freeze checks every round."""
        if view.event.frozen_at is None:
            return
        event_id = view.event.id
        before = [RoundSize.of(r) for r in await RoundRepository(self.session, event_id).all()]
        saved = RoundSize(number, settings.winners, settings.prior_winners, settings.prize)
        after = [*(r for r in before if r.number != number), saved]
        entries = await EntryRepository(self.session, event_id).count()
        check_change(entries, before, after, number)

    @staticmethod
    def _columns(settings: RoundSettings) -> dict[str, object]:
        return {
            "prize": settings.prize,
            "winners": settings.winners,
            "batch_size": settings.batch_size,
            "alternates": settings.alternates,
            "prior_winners": str(settings.prior_winners),
            "live_view": settings.live_view,
            "reveal_mode": settings.reveal_mode,
        }

    async def _round(self, event_id: uuid.UUID, number: int) -> Round:
        round_ = await RoundRepository(self.session, event_id).get(number)
        if round_ is None:
            raise NotFoundError(f"there's no round {number}")
        return round_

    def _by(self, payload: dict[str, CanonicalValue]) -> dict[str, CanonicalValue]:
        """``payload`` naming the account that acted (the owner or an operator), by ID only:
        the record is public."""
        return payload | {"by": self.events.actor_id}

    async def _log(
        self, type_: str, event_id: uuid.UUID, payload: dict[str, CanonicalValue]
    ) -> None:
        await self.events.audit(event_id).append(type_, payload, self.clock())

    # --- drawing ---------------------------------------------------------------------------

    async def round_state(self, event_id: uuid.UUID, number: int) -> RoundState:
        await self.events.authorize(event_id, Action.VIEW)
        return await self._state(event_id, await self._draws(event_id, number))

    async def batch_winners(
        self, event_id: uuid.UUID, number: int, batch_number: int
    ) -> tuple[Batch, dict[str, str]]:
        """A revealed batch with its winners' labels (blank once private columns are deleted),
        for the winners export. 409 if it's voided or not revealed yet."""
        await self.events.authorize(event_id, Action.VIEW)
        batch = (await self._draws(event_id, number)).batch(number, batch_number)
        if not batch.counts:
            raise VoidedBatchError(f"round {number} batch {batch_number} is voided")
        if batch.status is not BatchStatus.REVEALED:
            raise BatchNotRevealedError(f"round {number} batch {batch_number} isn't revealed yet")
        entries = EntryRepository(self.session, event_id)
        return batch, await entries.labels(batch.winners, id_fallback=False)

    async def _state(self, event_id: uuid.UUID, draws: _Draws) -> RoundState:
        number = draws.round.number
        mine = [b for b in draws.batches if b.round == number]
        entries = EntryRepository(self.session, event_id)
        labels = await entries.labels(_shown(mine))
        eligible = await self._eligible(event_id, draws.round, draws.batches)
        return RoundState(draws.round, mine, _drawn(draws.batches, number), labels, eligible)

    async def _eligible(self, event_id: uuid.UUID, round_: Round, batches: list[Batch]) -> int:
        """How many entries the round's next batch would draw from."""
        entries = await EntryRepository(self.session, event_id).count()
        return entries - len(_ineligible(batches, round_))

    async def _check_first_batch(
        self, event_id: uuid.UUID, round_: Round, batches: list[Batch]
    ) -> None:
        """Refuse a round's first batch if the round can't have all its winners
        (``rules.rounds.check_first_batch``): an event frozen before the freeze checked rounds."""
        entries = await EntryRepository(self.session, event_id).count()
        eligible = entries - len(_ineligible(batches, round_))
        check_first_batch(RoundSize.of(round_), entries=entries, eligible=eligible)

    async def _draws(self, event_id: uuid.UUID, number: int) -> _Draws:
        round_ = await self._round(event_id, number)
        logged = await draw_events(self.events.audit(event_id))
        return _Draws(round_, logged, await self._replay(event_id, logged))

    async def _replay(
        self,
        event_id: uuid.UUID,
        events: list[dict[str, Any]],
        *,
        logged: bool = True,
        prepare: bool = False,
    ) -> list[Batch]:
        """Batches after ``events``; ``logged=False`` for a step being checked before logging,
        ``prepare=True`` before checking one (see ``Replays.batches``)."""
        entries = EntryRepository(self.session, event_id)
        return await self.replays.batches(
            event_id, events, entries.for_replay, keep=logged, prepare=prepare
        )

    # --- redraws and voids -----------------------------------------------------------------

    async def redraw(
        self, event_id: uuid.UUID, number: int, batch_number: int, entry_id: str, reason: str
    ) -> RoundState:
        """Replace one winner with the batch's next unused alternate. Nobody picks it: it's the
        next position of the sequence committed before the beacon."""
        await self.events.authorize_locked(event_id, Action.REDRAW)
        draws = await self._draws(event_id, number)
        batch = draws.batch(number, batch_number)
        if batch is not draws.batches[-1]:
            raise RoundClosedError(
                f"round {number} batch {batch_number} is closed: a later batch has been committed"
            )
        if batch.status is not BatchStatus.REVEALED:
            raise BatchNotRevealedError("only a revealed batch's winners can be redrawn")
        if entry_id not in batch.winners:
            raise InvalidInputError(f"{entry_id} isn't a winner of this batch")
        return await self._append(
            event_id, draws, "draw.redraw", [Redraw(number, batch_number, entry_id, reason)]
        )

    async def void_batch(
        self, event_id: uuid.UUID, number: int, batch_number: int, reason: str
    ) -> RoundState:
        """Void the latest batch. Its result stays in the log; the next draw commits afresh."""
        await self.events.authorize_locked(event_id, Action.VOID)
        draws = await self._draws(event_id, number)
        batch = draws.batch(number, batch_number)
        if not batch.counts:
            raise AlreadyVoidedError(f"round {number} batch {batch_number} is already voided")
        if batch is not draws.counting()[-1]:
            raise RoundClosedError(
                "only the latest batch can be voided; to undo earlier batches of the current"
                " round, void the round"
            )
        self._require_no_due_beacon(batch)
        void = Void(number, batch_number, reason)
        return await self._append(event_id, draws, "draw.void", [void])

    async def void_round(self, event_id: uuid.UUID, number: int, reason: str) -> RoundState:
        """Void every batch of the latest round, newest first."""
        await self.events.authorize_locked(event_id, Action.VOID)
        draws = await self._draws(event_id, number)
        counting = draws.counting()
        mine = [b for b in counting if b.round == number]
        if not mine:
            raise ConflictError(f"round {number} has no batches to void")
        if counting[-1].round != number:
            raise RoundClosedError(f"round {number} is closed: a later round has started")
        self._require_no_due_beacon(mine[-1])
        voids: list[Event] = [Void(number, b.batch, reason) for b in reversed(mine)]
        return await self._append(event_id, draws, "draw.void", voids)

    def _require_no_due_beacon(self, batch: Batch) -> None:
        """A pending batch can be voided only before its beacon is out. After that anyone can
        work out its winners, so its result must reach the log first."""
        beacon_round = committed_round(batch)
        if batch.status is BatchStatus.COMMITTED and self.clock() >= _due_at(beacon_round):
            raise BeaconDueError(
                f"drand round {beacon_round} is out; wait for the batch to be revealed, then void"
                " it if needed"
            )

    async def _append(
        self, event_id: uuid.UUID, draws: _Draws, kind: str, events: list[Event]
    ) -> RoundState:
        """Check ``events`` against the engine's rules, log them and return the new state. A
        pending batch that's voided leaves ``pending_batches``, so the resolver skips it."""
        new = [event_json(e) for e in events]
        try:
            batches = await self._replay(event_id, [*draws.logged, *new], logged=False)
        except ReplayError as error:
            if error.code is ErrorCode.ALTERNATES_EXHAUSTED:
                raise AlternatesExhaustedError(
                    "this batch has no reserves left; void it to draw again"
                ) from None
            raise _draw_refusal(error) from None
        if draws.batches[-1].status is BatchStatus.COMMITTED and not batches[-1].counts:
            await self.pending.remove(event_id)
        for payload in new:
            await self._log(kind, event_id, self._by({"event": payload}))
        await self.session.commit()
        return await self._state(event_id, _Draws(draws.round, [*draws.logged, *new], batches))

    async def draw_batch(
        self, event_id: uuid.UUID, number: int, expected: int | None = None
    ) -> Batch:
        """Commit the round's next batch to a drand round ``beacon_lead`` ahead. The resolver
        reveals it once that round is published.

        The round is picked from this server's clock as late as possible, after the replay, and
        checked against the newest round drand has published, so neither a slow clock nor a slow
        replay can commit to a beacon anyone may already know."""
        await self.events.authorize(event_id, Action.DRAW)
        latest = await self._latest_beacon_round()  # before the lock: it's a network call
        latest_at = self.clock()
        # Draws for one event happen one at a time.
        event = (await self.events.lock_for(event_id, Action.DRAW)).event
        if event.frozen_at is None:
            raise ConflictError("freeze the entry list before drawing")
        round_ = await self._round(event_id, number)
        if await self.pending.for_event(event_id) is not None:
            raise ConflictError("the previous batch is still waiting for its beacon")

        logged = await draw_events(self.events.audit(event_id))
        # Prepared even for the first batch, so the step checked between picking the beacon round
        # and logging it never replays from scratch.
        batches = await self._replay(event_id, logged, prepare=True)
        await self._require_earlier_rounds_finished(event_id, number, batches)
        # Before the winners check: if another screen drew the round's last batch, this one
        # still hears that it was beaten to it.
        in_round = sum(1 for b in batches if b.round == number and b.counts)
        if expected is not None and expected != in_round + 1:
            raise BatchAlreadyDrawnError(
                f"round {number}'s next batch is {in_round + 1}, not {expected}: another screen"
                " drew meanwhile, so nothing was drawn"
            )
        remaining = round_.winners - _drawn(batches, number)
        if remaining <= 0:
            raise ConflictError(f"round {number} has all its {round_.winners} winners")
        if not any(b.round == number for b in batches):
            await self._check_first_batch(event_id, round_, batches)

        beacon_round = self._beacon_round(batches, latest)
        commit = Commit(
            round=number,
            batch=in_round + 1,
            batch_size=min(round_.batch_size, remaining),
            alternates=round_.alternates,
            prior_winners=PriorWinners(round_.prior_winners),
            beacon_round=beacon_round,
        )
        try:
            batch = (await self._replay(event_id, [*logged, event_json(commit)], logged=False))[-1]
        except ReplayError as error:
            eligible = await self._eligible(event_id, round_, batches)
            shortfall = Shortfall(number, eligible, commit.batch_size, _voidable_redraws(batches))
            raise _draw_refusal(error, shortfall) from None
        assert batch.status is BatchStatus.COMMITTED
        self._require_lead(beacon_round, latest, latest_at)

        payload: dict[str, CanonicalValue] = {
            "event": event_json(commit),
            "commitmentHash": batch.commitment_hash.hex(),
        }
        await self._log("draw.commit", event_id, payload)
        await self.pending.add(
            PendingBatch(
                event_id=event_id,
                round=commit.round,
                batch=commit.batch,
                beacon_round=beacon_round,
                due_at=_due_at(beacon_round),
            )
        )
        await self.session.commit()
        self.drand.on_commit()
        return batch

    def _beacon_round(self, batches: list[Batch], latest: int) -> int:
        beacon_round = round_at((self.clock() + self.settings.draws.beacon_lead).timestamp())
        if batches:
            beacon_round = max(beacon_round, committed_round(batches[-1]) + 1)
        if beacon_round <= latest:
            raise BeaconRoundAlreadyPastError(
                f"drand has already published round {latest}, so round {beacon_round} can't be"
                " committed to; check the server's clock"
            )
        return beacon_round

    def _require_lead(self, beacon_round: int, latest: int, latest_at: datetime) -> None:
        """Just before logging: refuse if the beacon may be out within ``beacon_min_lead``.

        Two estimates of the time left; it's at least the smaller one. By this server's clock,
        the beacon is due at its round's time. By drand, which a slow clock can't fool: round
        ``latest`` was out by the time it was fetched, perhaps a whole period earlier, so the
        rounds after it are due no later than a period each after that, less the time since."""
        now = self.clock()
        by_clock = round_time(beacon_round) - now.timestamp()
        rounds_after = beacon_round - latest - 1
        by_drand = rounds_after * PERIOD_SECONDS - (now - latest_at).total_seconds()
        lead = min(by_clock, by_drand)
        if lead < self.settings.draws.beacon_min_lead.total_seconds():
            raise BeaconLeadTooShortError(
                f"drand round {beacon_round} may be out within {max(lead, 0):.0f} s, too soon to"
                " commit to safely; draw again"
            )

    async def draw_check(self, event_id: uuid.UUID) -> DrawCheck:
        """Ask drand for its newest round, as a draw would, without committing anything."""
        await self.events.authorize(event_id, Action.DRAW)
        try:
            return DrawCheck(await self.drand.beacons.latest_round())
        except DrandError:
            return DrawCheck(None)

    async def _latest_beacon_round(self) -> int:
        try:
            return await self.drand.beacons.latest_round()
        except DrandError as error:
            raise BeaconUnavailableError(
                "drand can't be reached, so a batch can't be committed; try again shortly"
            ) from error

    async def _require_earlier_rounds_finished(
        self, event_id: uuid.UUID, number: int, batches: list[Batch]
    ) -> None:
        """Rounds are drawn in order: who an earlier round excludes depends on its winners."""
        for earlier in await RoundRepository(self.session, event_id).all():
            if earlier.number >= number:
                break
            if _drawn(batches, earlier.number) < earlier.winners:
                raise ConflictError(f"finish round {earlier.number} before drawing round {number}")
