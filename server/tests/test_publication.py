"""The publishing rule, over hand-written logs."""

from typing import Any

from glassbowl_server.live.publication import LogRecord, RoundRule, publish


def _configured(seq: int, number: int) -> LogRecord:
    return LogRecord(seq, "round.configured", {"round": number})


def _draw(seq: int, type_: str, number: int, batch: int, **fields: Any) -> LogRecord:
    event = {"type": type_, "round": number, "batch": batch, **fields}
    return LogRecord(seq, f"draw.{type_}", {"event": event})


def _commit(seq: int, number: int, batch: int, size: int = 1) -> LogRecord:
    return _draw(seq, "commit", number, batch, batchSize=size)


def test_a_live_round_publishes_each_record_as_it_is_logged() -> None:
    log = [
        _configured(1, 1),
        LogRecord(2, "entries.frozen", {}),
        _commit(3, 1, 1),
        _draw(4, "reveal", 1, 1),
        _draw(5, "redraw", 1, 1),
    ]
    publication = publish(log, {1: RoundRule(winners=1, live_view=True)})
    assert publication.published_at == {1: 1, 3: 3, 4: 4, 5: 5}
    assert publication.version == 5
    assert not publication.is_public(2)  # not a draw record
    (commitment,) = publication.commitments
    assert commitment.records == [3, 4, 5]
    assert publication.latest_public(commitment, 4) == 4


def test_a_live_off_round_holds_results_until_it_has_all_its_winners() -> None:
    log = [
        _configured(1, 1),
        _commit(2, 1, 1),
        _draw(3, "reveal", 1, 1),
        _commit(4, 1, 2),
        _draw(5, "reveal", 1, 2),
    ]
    rules = {1: RoundRule(winners=2, live_view=False)}
    held = publish(log[:4], rules)
    assert held.published_at == {1: 1, 2: 2, 4: 4}  # commitments only
    assert held.version == 4

    ended = publish(log, rules)
    assert ended.published_at == {1: 1, 2: 2, 4: 4, 3: 5, 5: 5}
    assert ended.version == 5
    assert not ended.is_public(3, version=4)  # the view as of version 4 stays as it was


def test_publication_never_goes_back_when_a_void_reopens_a_live_off_round() -> None:
    log = [
        _configured(1, 1),
        _commit(2, 1, 1),
        _draw(3, "reveal", 1, 1),  # the round ends here: published at 3
        _draw(4, "void", 1, 1),  # reopened; the void is held
        _commit(5, 1, 1),
    ]
    publication = publish(log, {1: RoundRule(winners=1, live_view=False)})
    assert publication.published_at == {1: 1, 2: 2, 3: 3, 5: 5}
    first, second = publication.commitments
    assert publication.latest_public(first, publication.version) == 3
    assert publication.latest_public(second, publication.version) == 5


def _closed(seq: int) -> LogRecord:
    return LogRecord(seq, "event.closed", {"by": "owner", "reason": "account deleted"})


def test_closing_the_event_releases_what_a_live_off_round_holds() -> None:
    log = [
        _configured(1, 1),
        _commit(2, 1, 1),
        _draw(3, "reveal", 1, 1),
        _commit(4, 1, 2),
        _closed(5),
    ]
    publication = publish(log, {1: RoundRule(winners=2, live_view=False)})
    assert publication.published_at == {1: 1, 2: 2, 3: 5, 4: 4}
    assert publication.version == 5
    assert not publication.is_public(3, version=4)  # the view as of version 4 stays as it was
    assert not publication.is_public(5)  # the closure itself isn't a draw record


def test_after_the_event_closes_a_live_off_round_publishes_at_once() -> None:
    log = [
        _configured(1, 1),
        _commit(2, 1, 1),
        _closed(3),
        _draw(4, "reveal", 1, 1),
        _commit(5, 1, 2),
        _draw(6, "reveal", 1, 2),
    ]
    publication = publish(log, {1: RoundRule(winners=3, live_view=False)})
    assert publication.published_at == {1: 1, 2: 2, 4: 4, 5: 5, 6: 6}
    assert publication.version == 6


def test_closing_an_event_with_nothing_held_moves_nothing() -> None:
    log = [
        _configured(1, 1),
        _commit(2, 1, 1),
        _draw(3, "reveal", 1, 1),
    ]
    rules = {1: RoundRule(winners=1, live_view=False)}
    before = publish(log, rules)
    after = publish([*log, _closed(4)], rules)
    assert after.published_at == before.published_at == {1: 1, 2: 2, 3: 3}
    assert after.version == before.version == 3
