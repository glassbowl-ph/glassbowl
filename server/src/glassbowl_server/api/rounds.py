"""Round settings, round state and drawing a batch."""

import csv
import io
import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, status
from fastapi.responses import Response
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationInfo,
    field_validator,
)

from glassbowl_draw.drand import round_time
from glassbowl_draw.raffle import Batch, PriorWinners
from glassbowl_server.api.csv_cells import spreadsheet_safe
from glassbowl_server.api.deps import DrawServiceDep
from glassbowl_server.draws.log import committed_round
from glassbowl_server.entries.parsing import MAX_ENTRIES
from glassbowl_server.models import Round
from glassbowl_server.services.draws import (
    RevealMode,
    RoundSettings,
    RoundState,
)

router = APIRouter(tags=["rounds"])


def _within(name: str, low: int) -> AfterValidator:
    """A whole-number range check that says what's wrong in a sentence the form can show, rather
    than Pydantic's "Input should be greater than or equal to 1". The web app checks the same."""
    lowest = "0 or more" if low == 0 else f"at least {low}"

    def check(value: int) -> int:
        if value < low:
            raise ValueError(f"{name} must be a whole number, {lowest}.")
        if value > MAX_ENTRIES:
            raise ValueError(f"{name} can be at most {MAX_ENTRIES:,}.")
        return value

    return AfterValidator(check)


class RoundIn(BaseModel):
    prize: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    winners: Annotated[int, _within("Winners", 1)]
    """Winners in the whole round, drawn over as many batches as it takes."""
    batch_size: Annotated[int, _within("Per batch", 1)]
    alternates: Annotated[int, _within("Alternates", 0)] | None = None
    """Fallbacks for single-winner redraws in each batch; defaults to the batch size."""
    prior_winners: PriorWinners = PriorWinners.EXCLUDE
    live_view: bool = True
    reveal_mode: RevealMode = "batch"
    """The presenter's starting mode for each batch; the operator can switch per batch."""

    @field_validator("batch_size")
    @classmethod
    def _batch_fits(cls, batch_size: int, info: ValidationInfo) -> int:
        # A field validator, so the 422 names batch_size and the form can mark that field.
        winners = info.data.get("winners")
        if winners is not None and batch_size > winners:
            raise ValueError("Per batch can't be more than the winners.")
        return batch_size

    def settings(self) -> RoundSettings:
        alternates = self.batch_size if self.alternates is None else self.alternates
        return RoundSettings(
            self.prize,
            self.winners,
            self.batch_size,
            alternates,
            self.prior_winners,
            self.live_view,
            self.reveal_mode,
        )


class RoundOut(BaseModel):
    number: int
    prize: str
    winners: int
    batch_size: int
    alternates: int
    prior_winners: PriorWinners
    live_view: bool
    reveal_mode: RevealMode

    @classmethod
    def of(cls, round_: Round) -> "RoundOut":
        return cls(
            number=round_.number,
            prize=round_.prize,
            winners=round_.winners,
            batch_size=round_.batch_size,
            alternates=round_.alternates,
            prior_winners=PriorWinners(round_.prior_winners),
            live_view=round_.live_view,
            reveal_mode="one" if round_.reveal_mode == "one" else "batch",
        )


class DrawCheckOut(BaseModel):
    beacon_reachable: bool
    latest_round: int | None
    """The newest drand round this server could fetch."""
    latest_at: datetime | None
    """When that round was published."""


class WinnerOut(BaseModel):
    id: str
    label: str


class ReplacementOut(BaseModel):
    entry: WinnerOut
    """The winner who was replaced."""
    replaced_by: WinnerOut
    reason: str


class BatchOut(BaseModel):
    round: int
    batch: int
    status: str
    batch_size: int
    beacon_round: int
    reveal_at: datetime
    """When drand publishes the beacon round; the batch is revealed shortly after."""
    commitment: dict[str, Any]
    commitment_hash: str
    winners: list[WinnerOut]
    replacements: list[ReplacementOut]
    """Single-winner redraws, in order; each took the next alternate in the sequence."""
    void_reason: str | None

    @classmethod
    def of(cls, batch: Batch, labels: dict[str, str]) -> "BatchOut":
        beacon_round = committed_round(batch)

        def entry(entry_id: str) -> WinnerOut:
            return WinnerOut(id=entry_id, label=labels.get(entry_id, entry_id))

        return cls(
            round=batch.round,
            batch=batch.batch,
            status=str(batch.status),
            batch_size=batch.batch_size,
            beacon_round=beacon_round,
            reveal_at=datetime.fromtimestamp(round_time(beacon_round), UTC),
            commitment=dict(batch.commitment),
            commitment_hash=batch.commitment_hash.hex(),
            winners=[entry(i) for i in batch.winners],
            replacements=[
                ReplacementOut(
                    entry=entry(r.entry_id), replaced_by=entry(r.replaced_by), reason=r.reason
                )
                for r in batch.replacements
            ],
            void_reason=batch.void_reason,
        )


class RoundStateOut(RoundOut):
    drawn: int
    eligible: int
    """How many entries the round's next batch would draw from."""
    batches: list[BatchOut]

    @classmethod
    def of_state(cls, state: RoundState) -> "RoundStateOut":
        return cls(
            **RoundOut.of(state.round).model_dump(),
            drawn=state.drawn,
            eligible=state.eligible,
            batches=[BatchOut.of(b, state.labels) for b in state.batches],
        )


Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
"""Why a winner was redrawn or a batch voided. It goes into the public audit log."""


class RedrawIn(BaseModel):
    entry_id: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    reason: Reason


class VoidIn(BaseModel):
    reason: Reason


@router.get("/events/{event_id}/rounds")
async def list_rounds(event_id: uuid.UUID, draws: DrawServiceDep) -> list[RoundOut]:
    return [RoundOut.of(r) for r in await draws.rounds(event_id)]


@router.post("/events/{event_id}/rounds", status_code=status.HTTP_201_CREATED)
async def add_round(event_id: uuid.UUID, body: RoundIn, draws: DrawServiceDep) -> RoundOut:
    return RoundOut.of(await draws.add_round(event_id, body.settings()))


@router.put("/events/{event_id}/rounds/{number}")
async def update_round(
    event_id: uuid.UUID, number: int, body: RoundIn, draws: DrawServiceDep
) -> RoundOut:
    return RoundOut.of(await draws.update_round(event_id, number, body.settings()))


@router.get("/events/{event_id}/rounds/{number}")
async def round_state(event_id: uuid.UUID, number: int, draws: DrawServiceDep) -> RoundStateOut:
    return RoundStateOut.of_state(await draws.round_state(event_id, number))


@router.get("/events/{event_id}/draw-check")
async def draw_check(event_id: uuid.UUID, draws: DrawServiceDep) -> DrawCheckOut:
    """The pre-draw check's server side: can this server reach drand right now? A draw needs it
    to commit a batch, and the resolver to reveal one."""
    check = await draws.draw_check(event_id)
    return DrawCheckOut(
        beacon_reachable=check.latest_round is not None,
        latest_round=check.latest_round,
        latest_at=check.latest_at,
    )


class DrawIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    batch: int | None = Field(default=None, ge=1)
    """The batch number the caller expects to draw. When another screen has drawn it meanwhile
    the answer is 409 and nothing is drawn, so a stale projector can't draw twice."""


@router.post("/events/{event_id}/rounds/{number}/batches", status_code=status.HTTP_201_CREATED)
async def draw_batch(
    event_id: uuid.UUID, number: int, draws: DrawServiceDep, body: DrawIn | None = None
) -> BatchOut:
    """Commit the round's next batch. Winners appear once its drand round is published."""
    expected = body.batch if body else None
    return BatchOut.of(await draws.draw_batch(event_id, number, expected), {})


@router.get("/events/{event_id}/rounds/{number}/batches/{batch}/winners.csv")
async def winners_csv(
    event_id: uuid.UUID, number: int, batch: int, draws: DrawServiceDep
) -> Response:
    """A revealed batch's winners in committed order, a redraw's replacement in the place of
    the winner it replaced. Labels are blank once the private columns are deleted."""
    found, labels = await draws.batch_winners(event_id, number, batch)
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["round", "batch", "position", "id", "label"])
    for position, entry_id in enumerate(found.winners, start=1):
        writer.writerow(
            [
                found.round,
                found.batch,
                position,
                spreadsheet_safe(entry_id),
                spreadsheet_safe(labels.get(entry_id, "")),
            ]
        )
    name = f"round-{found.round}-batch-{found.batch}-winners.csv"
    headers = {"Content-Disposition": f'attachment; filename="{name}"'}
    return Response(buffer.getvalue(), media_type="text/csv; charset=utf-8", headers=headers)


@router.post("/events/{event_id}/rounds/{number}/batches/{batch}/redraws")
async def redraw(
    event_id: uuid.UUID, number: int, batch: int, body: RedrawIn, draws: DrawServiceDep
) -> RoundStateOut:
    """Replace one winner (a no-show, say) with the batch's next unused alternate."""
    state = await draws.redraw(event_id, number, batch, body.entry_id, body.reason)
    return RoundStateOut.of_state(state)


@router.post("/events/{event_id}/rounds/{number}/batches/{batch}/void")
async def void_batch(
    event_id: uuid.UUID, number: int, batch: int, body: VoidIn, draws: DrawServiceDep
) -> RoundStateOut:
    """Void the latest batch (owner only). It stays in the log; drawing again recommits."""
    return RoundStateOut.of_state(await draws.void_batch(event_id, number, batch, body.reason))


@router.post("/events/{event_id}/rounds/{number}/void")
async def void_round(
    event_id: uuid.UUID, number: int, body: VoidIn, draws: DrawServiceDep
) -> RoundStateOut:
    """Void every batch of the latest round (owner only)."""
    return RoundStateOut.of_state(await draws.void_round(event_id, number, body.reason))
