import uuid

import pytest

from glassbowl_measure import grant
from glassbowl_measure.api import MeasureError
from glassbowl_measure.database import asyncpg_url
from glassbowl_measure.grant import Grant, owner_url_from_environment
from glassbowl_server.models import Plan


def test_neons_connection_string_becomes_an_asyncpg_url() -> None:
    neon = (
        "postgresql://owner:secret@ep-x.eu-central-1.aws.neon.tech/glassbowl"
        "?sslmode=require&channel_binding=require"
    )
    assert asyncpg_url(neon, "GB_X") == (
        "postgresql+asyncpg://owner:secret@ep-x.eu-central-1.aws.neon.tech/glassbowl?ssl=require"
    )


def test_an_asyncpg_url_is_kept() -> None:
    url = "postgresql+asyncpg://local_owner@localhost:5432/glassbowl"
    assert asyncpg_url(url, "GB_X") == url


def test_other_schemes_are_refused() -> None:
    with pytest.raises(MeasureError, match="postgresql://"):
        asyncpg_url("mysql://root@localhost/glassbowl", "GB_X")


def test_the_owner_url_comes_only_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(grant.OWNER_URL_VARIABLE, raising=False)
    with pytest.raises(MeasureError, match=grant.OWNER_URL_VARIABLE):
        owner_url_from_environment()


@pytest.mark.parametrize(
    ("entries", "expected"),
    [
        (1_000, Grant(Plan.PASS, None)),
        (3_000, Grant(Plan.PASS, None)),
        (3_001, Grant(Plan.CUSTOM, 3_001)),
        (20_000, Grant(Plan.CUSTOM, 20_000)),
    ],
)
def test_the_pass_covers_up_to_3000_and_a_custom_plan_the_rest(
    entries: int, expected: Grant
) -> None:
    assert Grant.for_entries(entries) == expected


def test_a_missing_url_fails_without_touching_a_database(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv(grant.OWNER_URL_VARIABLE, raising=False)
    assert grant.main(["--event", str(uuid.uuid4()), "--entries", "20000"]) == 1
    assert grant.OWNER_URL_VARIABLE in capsys.readouterr().err
