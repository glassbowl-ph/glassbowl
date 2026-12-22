import json
from pathlib import Path
from typing import Any

import pytest

from glassbowl_draw.canonical import MAX_SAFE_INTEGER, CanonicalJSONError, canonical_json


def test_sorts_keys_and_drops_whitespace() -> None:
    assert canonical_json({"b": 1, "a": [True, "x"]}) == b'{"a":[true,"x"],"b":1}'


def test_non_ascii_is_utf8_not_escaped() -> None:
    assert canonical_json("José") == '"José"'.encode()


def test_keys_sort_by_utf16_code_units() -> None:
    # U+1F600 is the surrogate pair D83D DE00, which sorts before U+FB01 (FB01) in UTF-16
    # even though its code point is larger.
    assert canonical_json({"ﬁ": 1, "\U0001f600": 2}) == '{"😀":2,"ﬁ":1}'.encode()


@pytest.mark.parametrize("value", [MAX_SAFE_INTEGER, -MAX_SAFE_INTEGER, 0, False])
def test_accepts_safe_integers_and_booleans(value: int) -> None:
    canonical_json({"v": value})


@pytest.mark.parametrize("value", [MAX_SAFE_INTEGER + 1, -MAX_SAFE_INTEGER - 1, 2**64])
def test_rejects_integers_outside_the_safe_range(value: int) -> None:
    with pytest.raises(CanonicalJSONError, match="outside"):
        canonical_json({"v": value})


@pytest.mark.parametrize("value", [1.5, 1.0, None, b"bytes", {1, 2}])
def test_rejects_other_types(value: object) -> None:
    with pytest.raises(CanonicalJSONError, match="not allowed"):
        canonical_json({"v": [value]})  # type: ignore[list-item]


def test_rejects_non_string_keys() -> None:
    with pytest.raises(CanonicalJSONError, match="not a string"):
        canonical_json({1: "x"})  # type: ignore[dict-item]


CANONICAL_VECTORS = json.loads(
    (Path(__file__).resolve().parents[3] / "vectors" / "canonical.json").read_text(encoding="utf-8")
)


@pytest.mark.parametrize("case", CANONICAL_VECTORS["accept"], ids=lambda c: c["name"])
def test_accept_vectors(case: dict[str, Any]) -> None:
    assert canonical_json(case["input"]) == case["canonical"].encode()


@pytest.mark.parametrize("case", CANONICAL_VECTORS["reject"], ids=lambda c: c["name"])
def test_reject_vectors(case: dict[str, Any]) -> None:
    with pytest.raises(CanonicalJSONError):
        canonical_json(case["input"])


def test_error_names_the_path() -> None:
    with pytest.raises(CanonicalJSONError, match=r"\$\.a\[1\]"):
        canonical_json({"a": ["ok", 2.5]})  # type: ignore[list-item]


@pytest.mark.parametrize("value", [{"s": "\ud800"}, {"\udc00": "x"}], ids=["value", "key"])
def test_rejects_unpaired_surrogates(value: Any) -> None:
    with pytest.raises(CanonicalJSONError, match="surrogate"):
        canonical_json(value)


@pytest.mark.parametrize("value", [{"name": chr(0xD800)}, {chr(0xDC00): "x"}])
def test_rejects_lone_surrogates_in_values_and_keys(value: dict[str, str]) -> None:
    with pytest.raises(CanonicalJSONError):
        canonical_json(value)
