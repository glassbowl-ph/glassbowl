"""Replaying an event's draw log, keeping the replay after every event (see ``draws/replays.py``).
It runs in a CPU thread (``glassbowl_server.cpu``): after a restart that's a Merkle root per batch
ever committed, which the Rust engine computes with the GIL released."""

from collections.abc import Sequence
from typing import Any

from glassbowl_draw.raffle import Entry, Replay


def replay(raffle_id: str, entries: Sequence[tuple[str, str]], events: list[Any]) -> list[Replay]:
    """The replays after 0, 1, … ``len(events)`` events. ``entries`` are ``(public_id,
    private_hash)`` pairs in list order."""
    start = Replay(raffle_id, [Entry(public_id, private_hash=h) for public_id, h in entries])
    return [start, *extended(start, events)]


def extended(start: Replay, events: list[Any]) -> list[Replay]:
    """The replays after each of ``events``, applied in turn to copies of ``start``, which is left
    as it was."""
    states: list[Replay] = []
    state = start
    for event in events:
        state = state.copy()
        state.extend_json([event])
        states.append(state)
    return states
