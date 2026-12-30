"""Whether each round's winners fit its pool (#135): the pure rule, without a database."""

import pytest

from glassbowl_draw.raffle import PriorWinners
from glassbowl_server.errors import RoundTooLargeError, status_code_for
from glassbowl_server.rules.rounds import (
    RoundSize,
    Shortfall,
    TooLarge,
    check_change,
    check_first_batch,
    check_fit,
    too_large,
)

EXCLUDE, INCLUDE = PriorWinners.EXCLUDE, PriorWinners.INCLUDE


def test_a_round_may_have_as_many_winners_as_the_list_has_entries() -> None:
    assert too_large(10, [RoundSize(1, 10, EXCLUDE)]) == []


def test_a_first_round_larger_than_the_list_is_too_large() -> None:
    assert too_large(5, [RoundSize(1, 8, EXCLUDE)]) == [TooLarge(1, 8, 5, 0)]


def test_a_round_that_includes_earlier_winners_draws_from_the_whole_list() -> None:
    rounds = [RoundSize(1, 8, EXCLUDE), RoundSize(2, 10, INCLUDE), RoundSize(3, 11, INCLUDE)]

    assert too_large(10, rounds) == [TooLarge(3, 11, 10, 0)]


def test_a_round_that_excludes_earlier_winners_loses_all_of_them() -> None:
    rounds = [RoundSize(1, 4, EXCLUDE), RoundSize(2, 4, INCLUDE), RoundSize(3, 3, EXCLUDE)]

    assert too_large(10, rounds) == [TooLarge(3, 3, 2, 8)]


def test_rounds_are_taken_in_number_order() -> None:
    rounds = [RoundSize(2, 7, EXCLUDE), RoundSize(1, 4, EXCLUDE)]

    assert too_large(10, rounds) == [TooLarge(2, 7, 6, 4)]


def test_a_pool_emptied_by_earlier_rounds_has_a_maximum_of_none() -> None:
    rounds = [RoundSize(1, 10, EXCLUDE), RoundSize(2, 1, EXCLUDE)]

    assert too_large(10, rounds) == [TooLarge(2, 1, 0, 10)]


def test_the_message_names_the_round_and_its_list() -> None:
    assert TooLarge(2, 8, 5, 0).message == "Round 2 asks for 8 winners, but the list has 5 entries."


def test_the_message_names_the_round_by_its_prize_too() -> None:
    message = TooLarge(1, 10, 4, 0, prize="Grand hamper").message
    assert message == "Round 1 · Grand hamper asks for 10 winners, but the list has 4 entries."


def test_the_message_names_the_earlier_winners_left_out() -> None:
    assert TooLarge(3, 5, 2, 8).message == (
        "Round 3 asks for 5 winners, but only 2 entries are left once earlier rounds' 8 winners"
        " are left out."
    )


def test_the_message_says_when_no_entries_are_left() -> None:
    assert TooLarge(2, 1, 0, 10).message == (
        "Round 2 asks for 1 winner, but no entries are left once earlier rounds' 10 winners are"
        " left out."
    )


def test_the_message_counts_one_in_the_singular() -> None:
    assert TooLarge(2, 1, 1, 1).message == (
        "Round 2 asks for 1 winner, but only 1 entry is left once earlier rounds' 1 winner is"
        " left out."
    )


def test_the_freeze_is_refused_with_a_422_naming_the_first_round_too_large() -> None:
    rounds = [RoundSize(1, 11, EXCLUDE), RoundSize(2, 12, INCLUDE)]

    with pytest.raises(RoundTooLargeError) as caught:
        check_fit(10, rounds)

    assert status_code_for(caught.value) == 422
    assert caught.value.details == {"round": 1, "winners": 11, "maximum": 10}


def test_rounds_that_fit_pass_the_freeze() -> None:
    check_fit(10, [RoundSize(1, 4, EXCLUDE), RoundSize(2, 6, EXCLUDE)])


def test_saving_a_round_too_large_marks_its_winners_field() -> None:
    before = [RoundSize(1, 4, EXCLUDE)]
    after = [*before, RoundSize(2, 7, EXCLUDE)]

    with pytest.raises(RoundTooLargeError) as caught:
        check_change(10, before, after, changed=2)

    message = TooLarge(2, 7, 6, 4).message
    assert caught.value.details == {
        "round": 2,
        "winners": 7,
        "maximum": 6,
        "fields": {"winners": message},
    }


def test_saving_a_round_that_breaks_a_later_one_names_the_later_round() -> None:
    before = [RoundSize(1, 4, EXCLUDE), RoundSize(2, 4, EXCLUDE)]
    after = [RoundSize(1, 8, EXCLUDE), RoundSize(2, 4, EXCLUDE)]

    with pytest.raises(RoundTooLargeError) as caught:
        check_change(10, before, after, changed=1)

    assert caught.value.details == {"round": 2, "winners": 4, "maximum": 2}


def test_a_round_too_large_already_doesnt_stop_changes_to_another() -> None:
    before = [RoundSize(1, 12, EXCLUDE), RoundSize(2, 3, INCLUDE)]
    after = [RoundSize(1, 12, EXCLUDE), RoundSize(2, 5, INCLUDE)]

    check_change(10, before, after, changed=2)


def test_a_round_too_large_already_is_refused_when_it_is_saved() -> None:
    before = [RoundSize(1, 12, EXCLUDE)]
    after = [RoundSize(1, 11, EXCLUDE)]

    with pytest.raises(RoundTooLargeError):
        check_change(10, before, after, changed=1)


def test_a_first_batch_is_refused_when_the_round_cant_have_all_its_winners() -> None:
    with pytest.raises(RoundTooLargeError) as caught:
        check_first_batch(RoundSize(3, 5, EXCLUDE), entries=10, eligible=2)

    assert caught.value.message == TooLarge(3, 5, 2, 8).message
    assert caught.value.details == {"round": 3, "winners": 5, "maximum": 2}


def test_a_first_batch_counts_the_real_pool_not_the_worst_case() -> None:
    check_first_batch(RoundSize(3, 5, EXCLUDE), entries=10, eligible=5)


def test_a_shortfall_says_how_many_can_win_and_how_many_the_batch_needs() -> None:
    assert Shortfall(1, 0, 1_200).message == (
        "Round 1 has too few entries left to draw: none can win, and the next batch needs 1,200."
    )


def test_a_shortfall_after_redraws_in_the_latest_batch_says_voiding_it_helps() -> None:
    assert Shortfall(2, 2, 3, void_batch=1).message == (
        "Round 2 has too few entries left to draw: only 2 can win, and the next batch needs 3."
        " Void batch 1 to put its entries back."
    )
