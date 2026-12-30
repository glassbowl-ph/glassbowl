"""A round's settings as the API reads them: its errors are sentences the setup form shows."""

from typing import Any

import pytest
from pydantic import ValidationError

from glassbowl_server.api.rounds import RoundIn


def _errors(**fields: Any) -> dict[str, str]:
    body = {"prize": "Bike", "winners": 10, "batch_size": 5, **fields}
    with pytest.raises(ValidationError) as caught:
        RoundIn.model_validate(body)
    return {str(e["loc"][0]): e["msg"].removeprefix("Value error, ") for e in caught.value.errors()}


def test_each_number_says_what_it_needs_under_its_own_name() -> None:
    assert _errors(winners=0) == {"winners": "Winners must be a whole number, at least 1."}
    assert _errors(batch_size=0) == {"batch_size": "Per batch must be a whole number, at least 1."}
    assert _errors(alternates=-1) == {"alternates": "Reserves must be a whole number, 0 or more."}
    assert _errors(alternates=20_001) == {"alternates": "Reserves can be at most 20,000."}
    assert _errors(winners=20_001, batch_size=1) == {"winners": "Winners can be at most 20,000."}
    assert _errors(batch_size=11) == {"batch_size": "Per batch can't be more than the winners."}


def test_empty_alternates_means_as_many_as_per_batch() -> None:
    settings = RoundIn.model_validate({"prize": "Bike", "winners": 10, "batch_size": 5}).settings()
    assert settings.alternates == 5
    assert RoundIn.model_validate({"prize": "B", "winners": 1, "batch_size": 1, "alternates": 0})
