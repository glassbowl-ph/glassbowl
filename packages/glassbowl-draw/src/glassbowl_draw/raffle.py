"""Batch commitments and the replay of a whole raffle from its event log.

Replay is how the server builds each commitment and how a verifier checks a published raffle:
both feed the same frozen entry list and the same events in, and must get the same pools, roots,
commitments and winners out. The replay itself is the Rust core's (``_engine.ReplayState``),
which also parses each event's JSON; the events, batches and errors are the Python types below.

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

import hashlib
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from glassbowl_draw import _engine
from glassbowl_draw.canonical import CanonicalJSONError, CanonicalValue, canonical_json

__all__ = [
    "GENESIS_HASH",
    "Batch",
    "BatchStatus",
    "Commit",
    "Disqualify",
    "Entry",
    "ErrorCode",
    "Event",
    "PriorWinners",
    "Redraw",
    "Replacement",
    "Replay",
    "ReplayError",
    "Reveal",
    "Void",
    "commitment_hash",
    "replay",
    "replay_json",
]

# --- the types ------------------------------------------------------------------------

GENESIS_HASH = bytes(32)
"""The ``prevCommitmentHash`` of a raffle's first commitment."""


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


# --- the replay, on the Rust core -------------------------------------------------------

_NOT_STRINGS = "entry IDs and private columns must be strings"


def commitment_hash(commitment: Mapping[str, CanonicalValue]) -> bytes:
    """SHA-256 of the commitment's canonical JSON."""
    return hashlib.sha256(canonical_json(commitment)).digest()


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


class _List:
    """What every copy of a replay shares: the frozen list's IDs (batches name entries by their
    position in it) and each committed batch's pool, by commitment hash. A pool never changes once
    committed, so copies hand out the same list instead of building another."""

    def __init__(self, ids: list[str]) -> None:
        self.ids = ids
        self.pools: dict[bytes, list[str]] = {}


class Replay:
    """A raffle replayed so far, which can be extended with more of its log: a server that keeps
    one per raffle applies only the events logged since, and gets the same batches as replaying
    the whole log.

    :meth:`copy` gives an independent replay to extend, so a kept one never changes under the
    batches it has handed out. Treat those batches as read-only.
    """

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
        privates = [_private(entry) for entry in entries]
        try:
            self._state = _engine.ReplayState(raffle_id, ids, privates)
        except UnicodeEncodeError:
            raise CanonicalJSONError("an entry contains an unpaired surrogate") from None
        self._list = _List(ids)
        self._batches: list[Batch] | None = None

    @property
    def applied(self) -> int:
        """How many events have been applied."""
        return self._state.applied

    @property
    def batches(self) -> list[Batch]:
        if self._batches is None:
            self._batches = [self._batch(i) for i in range(self._state.batch_count())]
        return self._batches

    def extend(self, events: Iterable[Event]) -> None:
        self.extend_json([_event_json(event) for event in events])

    def extend_json(self, events: Iterable[object]) -> None:
        """Apply events in their JSON form, parsing each just before it is applied. Errors carry
        the event's index in the whole log. An event that fails leaves this replay part-way
        through it: start again from a copy taken before."""
        self._state, failure = self._state.extended(list(events))
        self._batches = None
        if failure is not None:
            code, message, index = failure
            raise ReplayError(ErrorCode(code), f"{code}: {message}", index)

    def copy(self) -> "Replay":
        """The Rust state is immutable and extending replaces it, so a copy shares it."""
        twin = object.__new__(Replay)
        twin._state = self._state
        twin._list = self._list
        twin._batches = self._batches
        return twin

    def _batch(self, index: int) -> Batch:
        (
            round_,
            batch,
            prior_winners,
            commitment,
            commitment_hash_,
            status,
            sequence,
            winners,
            replacements,
            void_reason,
        ) = self._state.batch(index)
        ids = self._list.ids
        pool = self._list.pools.get(commitment_hash_)
        if pool is None:
            pool = [ids[i] for i in self._state.pool(index)]
            self._list.pools[commitment_hash_] = pool
        return Batch(
            round=round_,
            batch=batch,
            prior_winners=PriorWinners(prior_winners),
            pool=pool,
            commitment=dict(commitment),
            commitment_hash=commitment_hash_,
            status=BatchStatus(status),
            sequence=[ids[i] for i in sequence],
            winners=[ids[i] for i in winners],
            replacements=[Replacement(ids[a], ids[b], reason) for a, b, reason in replacements],
            void_reason=void_reason,
        )


def _private(entry: Entry) -> str | dict[str, str]:
    """An entry's private columns, or their stored hash, as the core takes them."""
    if (entry.private is None) == (entry.private_hash is None):
        raise ValueError("an entry needs exactly one of private and private_hash")
    if not isinstance(entry.id, str):
        raise CanonicalJSONError(_NOT_STRINGS)
    if entry.private_hash is not None:
        return entry.private_hash
    assert entry.private is not None
    columns = dict(entry.private)
    if not all(isinstance(k, str) and isinstance(v, str) for k, v in columns.items()):
        raise CanonicalJSONError(_NOT_STRINGS)
    return columns


def _event_json(event: Event) -> dict[str, Any]:
    """An event in the JSON form the log stores and the core parses."""
    match event:
        case Commit():
            return {
                "type": "commit",
                "round": event.round,
                "batch": event.batch,
                "batchSize": event.batch_size,
                "alternates": event.alternates,
                "priorWinners": str(event.prior_winners),
                "beaconRound": event.beacon_round,
            }
        case Reveal():
            return {
                "type": "reveal",
                "round": event.round,
                "batch": event.batch,
                "beaconRandomness": event.beacon_randomness.hex(),
            }
        case Redraw():
            return {
                "type": "redraw",
                "round": event.round,
                "batch": event.batch,
                "entryId": event.entry_id,
                "reason": event.reason,
            }
        case Disqualify():
            return {
                "type": "disqualify",
                "round": event.round,
                "entryId": event.entry_id,
                "reason": event.reason,
            }
        case Void():
            return {
                "type": "void",
                "round": event.round,
                "batch": event.batch,
                "reason": event.reason,
            }
