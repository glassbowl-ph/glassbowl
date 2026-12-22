"""Batch commitments and the replay of a whole raffle from its event log.

Replay is how the server builds each commitment and how a verifier checks a published raffle:
both feed the same frozen entry list and the same events in, and must get the same pools, roots,
commitments and winners out.

Events, in log order:

- ``commit``: commit to batch ``k`` of round ``R`` against a future drand round.
- ``reveal``: the drand round's randomness is out; the batch's winners follow.
- ``redraw``: replace one winner of the latest batch with its next alternate.
- ``disqualify``: remove an entry from the pool for the rest of a round.
- ``void``: cancel the most recent batch that isn't voided yet. Its winners and replacements
  stop counting. Voiding a whole round means voiding its batches from the last one back.

Pool rules: the pool for a batch is the frozen list in order, minus the round's winners and
replaced entries so far, minus entries disqualified for the round, and, when the round's
``priorWinners`` is ``EXCLUDE``, minus the final winners of earlier rounds. Voided batches count
for nothing. Every commitment, voided or not, is chained through ``prevCommitmentHash``.
"""

import copy
import hashlib
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from enum import StrEnum
from typing import Any

from glassbowl_draw._reference.canonical import (
    MAX_SAFE_INTEGER,
    CanonicalJSONError,
    CanonicalValue,
    canonical_json,
)
from glassbowl_draw._reference.merkle import (
    entry_leaf,
    entry_leaf_from_hash,
    leaf_hash,
    merkle_root_from_hashes,
)
from glassbowl_draw._reference.sampling import first_positions
from glassbowl_draw._reference.seed import HASH_SIZE, derive_seed

GENESIS_HASH = bytes(HASH_SIZE)


class PriorWinners(StrEnum):
    EXCLUDE = "EXCLUDE"
    INCLUDE = "INCLUDE"


class BatchStatus(StrEnum):
    COMMITTED = "COMMITTED"
    REVEALED = "REVEALED"
    VOIDED = "VOIDED"


class ErrorCode(StrEnum):
    INVALID_EVENT = "INVALID_EVENT"
    OUT_OF_SEQUENCE = "OUT_OF_SEQUENCE"
    BEACON_ROUND_NOT_LATER = "BEACON_ROUND_NOT_LATER"
    INCONSISTENT_ROUND_SETTINGS = "INCONSISTENT_ROUND_SETTINGS"
    POOL_TOO_SMALL = "POOL_TOO_SMALL"
    UNKNOWN_ENTRY = "UNKNOWN_ENTRY"
    NOT_A_WINNER = "NOT_A_WINNER"
    ALREADY_WON = "ALREADY_WON"
    ALTERNATES_EXHAUSTED = "ALTERNATES_EXHAUSTED"


class ReplayError(ValueError):
    """An event that the raffle's history doesn't allow. ``event_index`` is 0-based."""

    def __init__(self, code: ErrorCode, message: str, event_index: int | None = None) -> None:
        where = f"event {event_index}: " if event_index is not None else ""
        super().__init__(f"{where}{code}: {message}")
        self.code = code
        self.message = message
        self.event_index = event_index

    def __reduce__(self) -> tuple[type["ReplayError"], tuple[ErrorCode, str, int | None]]:
        # Picklable, for replays run in another process.
        return type(self), (self.code, self.message, self.event_index)


# --- inputs -------------------------------------------------------------------------------


@dataclass(frozen=True)
class Entry:
    """One row of the frozen list: its public ID and either its private columns or, once those
    are deleted, the ``private_columns_hash`` they had. Both give the same Merkle leaf."""

    id: str
    private: Mapping[str, str] | None = None
    private_hash: str | None = None

    def leaf(self) -> bytes:
        if (self.private is None) == (self.private_hash is None):
            raise ValueError("an entry needs exactly one of private and private_hash")
        if self.private_hash is not None:
            return entry_leaf_from_hash(self.id, self.private_hash)
        assert self.private is not None
        return entry_leaf(self.id, self.private)


@dataclass(frozen=True)
class Commit:
    round: int
    batch: int
    batch_size: int
    alternates: int
    prior_winners: PriorWinners
    beacon_round: int


@dataclass(frozen=True)
class Reveal:
    round: int
    batch: int
    beacon_randomness: bytes


@dataclass(frozen=True)
class Redraw:
    round: int
    batch: int
    entry_id: str
    reason: str


@dataclass(frozen=True)
class Disqualify:
    round: int
    entry_id: str
    reason: str


@dataclass(frozen=True)
class Void:
    round: int
    batch: int
    reason: str


type Event = Commit | Reveal | Redraw | Disqualify | Void


_FIELDS: dict[str, tuple[set[str], set[str]]] = {
    # event type: (required keys, optional keys), besides "type"
    "commit": ({"round", "batch", "batchSize", "beaconRound"}, {"alternates", "priorWinners"}),
    "reveal": ({"round", "batch", "beaconRandomness"}, set()),
    "redraw": ({"round", "batch", "entryId", "reason"}, set()),
    "disqualify": ({"round", "entryId", "reason"}, set()),
    "void": ({"round", "batch", "reason"}, set()),
}
_LOWERCASE_HEX = frozenset("0123456789abcdef")


def _invalid(message: str) -> ReplayError:
    return ReplayError(ErrorCode.INVALID_EVENT, message)


def _int(data: Mapping[str, Any], key: str) -> int:
    value = data[key]
    if not isinstance(value, int) or isinstance(value, bool):
        raise _invalid(f"{key} must be an integer, got {value!r}")
    return value


def _str(data: Mapping[str, Any], key: str) -> str:
    value = data[key]
    if not isinstance(value, str):
        raise _invalid(f"{key} must be a string, got {value!r}")
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        raise _invalid(f"{key} contains an unpaired surrogate") from None
    return value


def _hash(data: Mapping[str, Any], key: str) -> bytes:
    value = _str(data, key)
    if len(value) != 2 * HASH_SIZE or not set(value) <= _LOWERCASE_HEX:
        raise _invalid(f"{key} must be {2 * HASH_SIZE} lowercase hex characters")
    return bytes.fromhex(value)


def parse_event(data: object) -> Event:
    """Build an event from its JSON form, strictly.

    Keys are camelCase with a ``type`` field. Unknown keys, missing keys, values of the wrong JSON
    type (``true`` or ``1.5`` for an integer, ``"2"`` for a number) and hashes that aren't 64
    lowercase hex characters are all ``INVALID_EVENT``. A commit's ``alternates`` defaults to its
    ``batchSize`` and its ``priorWinners`` to ``EXCLUDE``. Anything that isn't a JSON object is
    ``INVALID_EVENT`` too.
    """
    if not isinstance(data, Mapping):
        raise _invalid(f"an event must be a JSON object, got {type(data).__name__}")
    kind = data.get("type")
    if not isinstance(kind, str) or kind not in _FIELDS:
        raise _invalid(f"unknown event type {kind!r}")
    required, optional = _FIELDS[kind]
    keys = set(data) - {"type"}
    if missing := required - keys:
        raise _invalid(f"{kind} is missing {sorted(missing)}")
    if unknown := keys - required - optional:
        raise _invalid(f"{kind} has unknown keys {sorted(unknown)}")

    event: Event
    match kind:
        case "commit":
            batch_size = _int(data, "batchSize")
            prior = data.get("priorWinners", PriorWinners.EXCLUDE.value)
            if not isinstance(prior, str) or prior not in {p.value for p in PriorWinners}:
                raise _invalid(f"priorWinners must be EXCLUDE or INCLUDE, got {prior!r}")
            event = Commit(
                round=_int(data, "round"),
                batch=_int(data, "batch"),
                batch_size=batch_size,
                alternates=_int(data, "alternates") if "alternates" in data else batch_size,
                prior_winners=PriorWinners(prior),
                beacon_round=_int(data, "beaconRound"),
            )
        case "reveal":
            randomness = _hash(data, "beaconRandomness")
            event = Reveal(_int(data, "round"), _int(data, "batch"), randomness)
        case "redraw":
            entry_id, reason = _str(data, "entryId"), _str(data, "reason")
            event = Redraw(_int(data, "round"), _int(data, "batch"), entry_id, reason)
        case "disqualify":
            event = Disqualify(_int(data, "round"), _str(data, "entryId"), _str(data, "reason"))
        case _:
            event = Void(_int(data, "round"), _int(data, "batch"), _str(data, "reason"))
    validate_event(event)
    return event


def validate_event(event: Event) -> None:
    """Check an event's own values, independent of history. Raises ``INVALID_EVENT``.

    Rounds, batches and beacon rounds are ≥ 1, ``batchSize`` ≥ 1, ``alternates`` ≥ 0, and every
    integer is at most ``2**53 - 1`` (the canonical JSON limit). Beacon randomness is 32 bytes.
    """
    minimums = {"round": 1, "batch": 1, "batch_size": 1, "alternates": 0, "beacon_round": 1}
    for name, minimum in minimums.items():
        value = getattr(event, name, None)
        if value is None:
            continue
        if not isinstance(value, int) or isinstance(value, bool):
            raise _invalid(f"{name} must be an integer")
        if not minimum <= value <= MAX_SAFE_INTEGER:
            raise _invalid(f"{name} must be between {minimum} and 2**53 - 1, got {value}")
    if isinstance(event, Reveal) and len(event.beacon_randomness) != HASH_SIZE:
        raise _invalid(f"beacon randomness must be {HASH_SIZE} bytes")


# --- outputs ------------------------------------------------------------------------------


@dataclass(frozen=True)
class Replacement:
    entry_id: str
    replaced_by: str
    reason: str


@dataclass
class Batch:
    round: int
    batch: int
    prior_winners: PriorWinners
    pool: list[str]
    commitment: dict[str, CanonicalValue]
    commitment_hash: bytes
    status: BatchStatus = BatchStatus.COMMITTED
    sequence: list[str] = field(default_factory=list)
    winners: list[str] = field(default_factory=list)
    replacements: list[Replacement] = field(default_factory=list)
    void_reason: str | None = None

    @property
    def batch_size(self) -> int:
        size = self.commitment["batchSize"]
        assert isinstance(size, int)
        return size

    @property
    def counts(self) -> bool:
        return self.status is not BatchStatus.VOIDED

    def to_json(self) -> dict[str, Any]:
        return {
            "round": self.round,
            "batch": self.batch,
            "status": str(self.status),
            "pool": self.pool,
            "commitment": self.commitment,
            "commitmentHash": self.commitment_hash.hex(),
            "sequence": self.sequence,
            "winners": self.winners,
            "replacements": [
                {"entryId": r.entry_id, "replacedBy": r.replaced_by, "reason": r.reason}
                for r in self.replacements
            ],
            "voidReason": self.void_reason,
        }


def commitment_hash(commitment: Mapping[str, CanonicalValue]) -> bytes:
    """SHA-256 of the commitment's canonical JSON."""
    return hashlib.sha256(canonical_json(commitment)).digest()


# --- replay -------------------------------------------------------------------------------


def replay(raffle_id: str, entries: Sequence[Entry], events: Iterable[Event]) -> list[Batch]:
    """Replay ``events`` over the frozen ``entries`` and return every batch, in commit order."""
    state = Replay(raffle_id, entries)
    state.extend(events)
    return state.batches


def replay_json(raffle_id: str, entries: Sequence[Entry], events: Iterable[object]) -> list[Batch]:
    """Replay an event log in its JSON form.

    Each event is parsed just before it is applied, so a malformed event stops replay at its own
    index, exactly like an event that breaks a rule.
    """
    state = Replay(raffle_id, entries)
    state.extend_json(events)
    return state.batches


class Replay:
    """A raffle replayed so far, which can be extended with more of its log: a server that keeps
    one per raffle applies only the events logged since, and gets the same batches as replaying
    the whole log.

    :meth:`copy` gives an independent replay to extend, so a kept one never changes under the
    batches it has handed out. Treat those batches as read-only.
    """

    def __init__(self, raffle_id: str, entries: Sequence[Entry]) -> None:
        self._raffle = _Raffle(raffle_id, entries)
        self.applied = 0
        """How many events have been applied."""

    @property
    def batches(self) -> list[Batch]:
        return self._raffle.batches

    def extend(self, events: Iterable[Event]) -> None:
        self._extend(events, lambda event: event)

    def extend_json(self, events: Iterable[object]) -> None:
        """Apply events in their JSON form, parsing each just before it is applied."""
        self._extend(events, parse_event)

    def _extend[T](self, events: Iterable[T], parse: Callable[[T], Event]) -> None:
        """Errors carry the event's index in the whole log. An event that fails leaves this replay
        part-way through it: start again from a copy taken before."""
        for event in events:
            try:
                self._raffle.apply(parse(event))
            except ReplayError as error:
                raise ReplayError(error.code, str(error), self.applied) from None
            self.applied += 1

    def copy(self) -> "Replay":
        twin = copy.copy(self)
        twin._raffle = self._raffle.copy()
        return twin


class _Raffle:
    def __init__(self, raffle_id: str, entries: Sequence[Entry]) -> None:
        ids = [entry.id for entry in entries]
        if len(set(ids)) != len(ids):
            raise ValueError("entry IDs must be unique")
        if not isinstance(raffle_id, str):
            raise ValueError("the raffle ID must be a string")
        try:
            canonical_json(raffle_id)
        except CanonicalJSONError as error:
            raise ValueError(f"the raffle ID isn't valid canonical JSON: {error}") from None
        self.raffle_id = raffle_id
        self.entries = list(entries)
        self.leaf_hashes = {entry.id: leaf_hash(entry.leaf()) for entry in entries}
        self.batches: list[Batch] = []
        self.disqualified: dict[int, set[str]] = {}

    def copy(self) -> "_Raffle":
        """A twin to apply more events to. Events change only the last batch (reveal, redraw) and
        the last counting one (void), so only those two are copied; the others, and every pool,
        are shared, and never change again. That makes a copy per event cheap."""
        twin = copy.copy(self)
        twin.batches = list(self.batches)
        counting = [i for i, b in enumerate(self.batches) if b.counts]
        for i in {len(self.batches) - 1, *counting[-1:]} - {-1}:
            b = self.batches[i]
            twin.batches[i] = replace(
                b,
                sequence=list(b.sequence),
                winners=list(b.winners),
                replacements=list(b.replacements),
            )
        twin.disqualified = {r: set(ids) for r, ids in self.disqualified.items()}
        return twin

    def apply(self, event: Event) -> None:
        validate_event(event)  # an event's own values first, then the rules against history
        match event:
            case Commit():
                self._commit(event)
            case Reveal():
                self._reveal(event)
            case Redraw():
                self._redraw(event)
            case Disqualify():
                self._disqualify(event)
            case Void():
                self._void(event)

    # -- state helpers

    def _counting(self) -> list[Batch]:
        return [b for b in self.batches if b.counts]

    def _current_round(self) -> int:
        return max((b.round for b in self._counting()), default=0)

    def _taken_in_round(self, round_: int) -> set[str]:
        taken: set[str] = set()
        for b in self._counting():
            if b.round == round_:
                taken.update(b.winners)
                taken.update(r.entry_id for r in b.replacements)
        return taken

    def _pool_for(self, round_: int, prior_winners: PriorWinners) -> list[str]:
        excluded = self._taken_in_round(round_) | self.disqualified.get(round_, set())
        if prior_winners is PriorWinners.EXCLUDE:
            for b in self._counting():
                if b.round < round_:
                    excluded.update(b.winners)
        return [entry.id for entry in self.entries if entry.id not in excluded]

    def _latest(self, round_: int, batch: int, *, counting_only: bool = False) -> Batch:
        candidates = self._counting() if counting_only else self.batches
        if not candidates or (candidates[-1].round, candidates[-1].batch) != (round_, batch):
            raise ReplayError(
                ErrorCode.OUT_OF_SEQUENCE, f"round {round_} batch {batch} is not the latest batch"
            )
        return candidates[-1]

    # -- events

    def _commit(self, event: Commit) -> None:
        self._check_can_commit(event)
        pool = self._pool_for(event.round, event.prior_winners)
        if len(pool) < event.batch_size:
            raise ReplayError(
                ErrorCode.POOL_TOO_SMALL,
                f"{len(pool)} eligible entries for a batch of {event.batch_size}",
            )
        commitment = self._commitment(event, pool)
        self.batches.append(
            Batch(
                round=event.round,
                batch=event.batch,
                prior_winners=event.prior_winners,
                pool=pool,
                commitment=commitment,
                commitment_hash=commitment_hash(commitment),
            )
        )

    def _check_can_commit(self, event: Commit) -> None:
        """The sequencing rules a commit must meet before its pool is worked out."""
        if self.batches and self.batches[-1].status is BatchStatus.COMMITTED:
            raise ReplayError(
                ErrorCode.OUT_OF_SEQUENCE, "the previous batch must be revealed or voided first"
            )
        current = self._current_round()
        in_current = sum(1 for b in self._counting() if b.round == current)
        allowed = {(current, in_current + 1), (current + 1, 1)} if current else {(1, 1)}
        if (event.round, event.batch) not in allowed:
            raise ReplayError(
                ErrorCode.OUT_OF_SEQUENCE,
                f"expected one of {sorted(allowed)}, got ({event.round}, {event.batch})",
            )
        for b in self._counting():
            if b.round == event.round and b.prior_winners is not event.prior_winners:
                raise ReplayError(
                    ErrorCode.INCONSISTENT_ROUND_SETTINGS,
                    f"round {event.round} already uses priorWinners {b.prior_winners}",
                )
        if self.batches:
            previous_round = self.batches[-1].commitment["beaconRound"]
            assert isinstance(previous_round, int)
            if event.beacon_round <= previous_round:
                raise ReplayError(
                    ErrorCode.BEACON_ROUND_NOT_LATER,
                    f"beacon round {event.beacon_round} is not after {previous_round}",
                )

    def _commitment(self, event: Commit, pool: list[str]) -> dict[str, CanonicalValue]:
        previous_hash = self.batches[-1].commitment_hash if self.batches else GENESIS_HASH
        return {
            "raffleId": self.raffle_id,
            "round": event.round,
            "batch": event.batch,
            "poolRoot": merkle_root_from_hashes([self.leaf_hashes[i] for i in pool]).hex(),
            "poolSize": len(pool),
            "batchSize": event.batch_size,
            "alternates": event.alternates,
            "priorWinners": str(event.prior_winners),
            "beaconRound": event.beacon_round,
            "prevCommitmentHash": previous_hash.hex(),
        }

    def _reveal(self, event: Reveal) -> None:
        batch = self._latest(event.round, event.batch)
        if batch.status is not BatchStatus.COMMITTED:
            raise ReplayError(ErrorCode.OUT_OF_SEQUENCE, "the batch is not awaiting its beacon")
        alternates = batch.commitment["alternates"]
        assert isinstance(alternates, int)
        length = min(len(batch.pool), batch.batch_size + alternates)
        seed = derive_seed(event.beacon_randomness, batch.commitment_hash)
        batch.sequence = [batch.pool[i] for i in first_positions(seed, len(batch.pool), length)]
        batch.winners = batch.sequence[: batch.batch_size]
        batch.status = BatchStatus.REVEALED

    def _redraw(self, event: Redraw) -> None:
        batch = self._latest(event.round, event.batch)
        if batch.status is not BatchStatus.REVEALED:
            raise ReplayError(ErrorCode.OUT_OF_SEQUENCE, "only a revealed batch can be redrawn")
        if event.entry_id not in batch.winners:
            raise ReplayError(ErrorCode.NOT_A_WINNER, f"{event.entry_id} is not a winner")
        next_position = batch.batch_size + len(batch.replacements)
        if next_position >= len(batch.sequence):
            raise ReplayError(
                ErrorCode.ALTERNATES_EXHAUSTED, "no alternates left: void the batch instead"
            )
        replacement = batch.sequence[next_position]
        batch.winners[batch.winners.index(event.entry_id)] = replacement
        batch.replacements.append(Replacement(event.entry_id, replacement, event.reason))

    def _disqualify(self, event: Disqualify) -> None:
        if event.entry_id not in self.leaf_hashes:
            raise ReplayError(ErrorCode.UNKNOWN_ENTRY, f"no entry {event.entry_id!r}")
        if event.round < self._current_round():
            raise ReplayError(ErrorCode.OUT_OF_SEQUENCE, f"round {event.round} is over")
        if any(event.entry_id in b.winners for b in self._counting() if b.round == event.round):
            raise ReplayError(
                ErrorCode.ALREADY_WON, f"{event.entry_id} already won: redraw it instead"
            )
        self.disqualified.setdefault(event.round, set()).add(event.entry_id)

    def _void(self, event: Void) -> None:
        batch = self._latest(event.round, event.batch, counting_only=True)
        batch.status = BatchStatus.VOIDED
        batch.void_reason = event.reason
