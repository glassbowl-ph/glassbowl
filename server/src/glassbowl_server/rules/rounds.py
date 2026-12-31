"""Whether each round's winners fit the entries it can draw from (#135).

An entry wins at most once a round, so a round can't ask for more winners than its pool, or the
engine refuses its last batch and every later round waits behind it. A round that lets earlier
winners win again (and round 1) draws from the whole list. One that leaves them out loses every
earlier round's winners, counted at each round's full size: the worst case, so a round that
passes can always be drawn, unless redraws take more entries out of its pool than planned. The
console blocks that case when it happens (``RoundState.eligible``), and ``Shortfall`` words the
server's refusal.

The rule runs at the freeze and on a round change after it, never on events already frozen, so
an event frozen with an oversized round before the rule existed can still change its other
rounds. Such a round is caught at its first batch instead (``check_first_batch``), while it can
still be edited.

The web app says the same before asking: keep the rule and its sentences in step with
``web/src/setup/rounds.ts`` (``oversizedRounds``, ``oversizedWords``, ``unstartedOversized``) and
``web/src/components/draw/words.ts`` (``shortfallWords``).
"""

from collections.abc import Sequence
from dataclasses import dataclass

from glassbowl_draw.raffle import PriorWinners
from glassbowl_server.errors import RoundTooLargeError
from glassbowl_server.models import Round


@dataclass(frozen=True)
class RoundSize:
    """What the rule needs of a round: its number, winners and whether earlier winners are out,
    and its prize to name it by."""

    number: int
    winners: int
    prior_winners: PriorWinners
    prize: str = ""

    @classmethod
    def of(cls, round_: Round) -> "RoundSize":
        prior = PriorWinners(round_.prior_winners)
        return cls(round_.number, round_.winners, prior, round_.prize)


def _count(n: int, one: str, many: str) -> str:
    return f"{n:,} {one if n == 1 else many}"


@dataclass(frozen=True)
class TooLarge:
    """A round asking for more winners than its pool can hold."""

    number: int
    winners: int
    maximum: int
    """The most winners the round can have."""
    earlier_winners: int
    """Earlier rounds' winners left out of its pool; 0 when none are."""
    prize: str = ""

    @property
    def message(self) -> str:
        # Keep in step with oversizedWords in web/src/setup/rounds.ts.
        name = f"Round {self.number} · {self.prize}" if self.prize else f"Round {self.number}"
        asks = f"{name} asks for {_count(self.winners, 'winner', 'winners')}"
        if not self.earlier_winners:
            return f"{asks}, but the list has {_count(self.maximum, 'entry', 'entries')}."
        left = (
            f"only {_count(self.maximum, 'entry is', 'entries are')}"
            if self.maximum
            else "no entries are"
        )
        earlier = _count(self.earlier_winners, "winner is", "winners are")
        return f"{asks}, but {left} left once earlier rounds' {earlier} left out."


def too_large(entries: int, rounds: Sequence[RoundSize]) -> list[TooLarge]:
    """The rounds of a list of ``entries`` whose winners don't fit their pool, in round order."""
    breaks: list[TooLarge] = []
    earlier = 0
    for round_ in sorted(rounds, key=lambda r: r.number):
        left_out = earlier if round_.prior_winners is PriorWinners.EXCLUDE else 0
        maximum = max(entries - left_out, 0)
        if round_.winners > maximum:
            breaks.append(TooLarge(round_.number, round_.winners, maximum, left_out, round_.prize))
        earlier += round_.winners
    return breaks


def _refusal(round_: TooLarge, *, saving: bool) -> RoundTooLargeError:
    details: dict[str, object] = {
        "round": round_.number,
        "winners": round_.winners,
        "maximum": round_.maximum,
    }
    if saving:  # the round being saved: its form marks the Winners field
        details["fields"] = {"winners": round_.message}
    return RoundTooLargeError(round_.message, details)


def check_fit(entries: int, rounds: Sequence[RoundSize]) -> None:
    """At the freeze: refuse if any round is too large, naming the first."""
    breaks = too_large(entries, rounds)
    if breaks:
        raise _refusal(breaks[0], saving=False)


def check_first_batch(round_: RoundSize, *, entries: int, eligible: int) -> None:
    """Before a round's first batch: refuse if its winners don't fit the ``eligible`` entries it
    draws from, of the list's ``entries``. Only an event frozen before the freeze
    checked rounds can get here; the round can still be edited, which it can't once a batch is
    committed. The pool is the round's real one, so earlier winners who won twice (an earlier
    round let them) don't count twice, and a round that can be drawn never is refused."""
    if round_.winners > eligible:
        left_out = entries - eligible
        oversized = TooLarge(round_.number, round_.winners, eligible, left_out, round_.prize)
        raise _refusal(oversized, saving=False)


@dataclass(frozen=True)
class Shortfall:
    """A round whose next batch needs more entries than it has left to draw from: redraws took
    them. ``void_batch`` is the latest batch, when its redraws took some, as voiding it puts them
    back."""

    round: int
    eligible: int
    needs: int
    void_batch: int | None = None

    @property
    def message(self) -> str:
        # Keep in step with shortfallWords in web/src/components/draw/words.ts.
        can_win = f"only {self.eligible:,} can win" if self.eligible else "none can win"
        sentence = (
            f"Round {self.round} has too few entries left to draw: {can_win}, and the next"
            f" batch needs {self.needs:,}."
        )
        if self.void_batch is None:
            return sentence
        return f"{sentence} Void batch {self.void_batch} to put its entries back."


def check_change(
    entries: int, before: Sequence[RoundSize], after: Sequence[RoundSize], changed: int
) -> None:
    """After the freeze, on saving round ``changed``: refuse if that round is too large, or the
    change makes another round too large. A round that was too large already is left alone, so
    an event frozen before this rule can still change its other rounds."""
    already = {round_.number for round_ in too_large(entries, before)}
    for round_ in too_large(entries, after):
        if round_.number == changed or round_.number not in already:
            raise _refusal(round_, saving=round_.number == changed)
