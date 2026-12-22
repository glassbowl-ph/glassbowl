"""The draw log: draw events kept in the audit chain, and replaying them with the draw engine.

Commit, reveal, redraw and void records (types ``draw.commit``, ``draw.reveal``, ``draw.redraw``,
``draw.void``) carry the engine's own event JSON under ``"event"``, so an event's batches are
always ``glassbowl_draw.raffle.replay_json`` over those records: the server and any verifier run
the same code on the same log. The raffle ID in commitments is the event's UUID.
"""

from collections.abc import Mapping
from typing import Any

from glassbowl_draw.canonical import CanonicalValue
from glassbowl_draw.raffle import Batch, Commit, Event, Redraw, Reveal, Void
from glassbowl_server.live.publication import DRAW_PREFIX
from glassbowl_server.repositories.audit import AuditRepository


def event_json(event: Event) -> dict[str, CanonicalValue]:
    """An engine event in the JSON form ``glassbowl_draw.raffle.replay_json`` reads."""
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
        case Void():
            return {
                "type": "void",
                "round": event.round,
                "batch": event.batch,
                "reason": event.reason,
            }
    raise NotImplementedError(f"{type(event).__name__} isn't logged by this server yet")


def committed_round(batch: Batch) -> int:
    """The drand round ``batch`` is committed to."""
    round_ = batch.commitment["beaconRound"]
    assert isinstance(round_, int)
    return round_


async def draw_events(audit: AuditRepository) -> list[dict[str, Any]]:
    """The engine events of the event's draw log, in order."""
    events: list[dict[str, Any]] = []
    for record in await audit.records(prefixes=(DRAW_PREFIX,)):
        event = record.payload["event"]
        assert isinstance(event, Mapping)
        events.append(dict(event))
    return events
