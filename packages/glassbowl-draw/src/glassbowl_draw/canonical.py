"""Canonical JSON for everything that is hashed: RFC 8785 (JCS) with a restricted value domain.

Allowed values are strings, booleans, integers with ``|x| < 2**53``, lists of allowed values and
objects with string keys. Floats and ``null`` are rejected so that every implementation produces
the same bytes without depending on number formatting. The domain is checked here, with the words
callers see; the Rust core writes the bytes.
"""

from collections.abc import Mapping, Sequence

from glassbowl_draw import _engine

MAX_SAFE_INTEGER = 2**53 - 1

type CanonicalValue = str | bool | int | Sequence[CanonicalValue] | Mapping[str, CanonicalValue]


class CanonicalJSONError(ValueError):
    """Raised when a value is outside the canonical JSON domain."""


def canonical_json(value: CanonicalValue) -> bytes:
    """Encode ``value`` as RFC 8785 canonical JSON (UTF-8), after checking its domain."""
    _check(value, "$")
    return _engine.canonical_json(value)


def _check(value: object, path: str) -> None:
    match value:
        case bool():
            return
        case str():
            _check_string(value, path)
        case int():
            if abs(value) > MAX_SAFE_INTEGER:
                raise CanonicalJSONError(f"{path}: integer {value} is outside ±(2**53 - 1)")
        case Mapping():
            for key, item in value.items():
                if not isinstance(key, str):
                    raise CanonicalJSONError(f"{path}: object key {key!r} is not a string")
                _check_string(key, f"{path} key")
                _check(item, f"{path}.{key}")
        case list() | tuple():
            for index, item in enumerate(value):
                _check(item, f"{path}[{index}]")
        case _:
            raise CanonicalJSONError(f"{path}: {type(value).__name__} is not allowed")


def _check_string(value: str, path: str) -> None:
    """Strings must be valid Unicode: an unpaired surrogate (possible in JavaScript) has no UTF-8
    encoding, so it's rejected rather than replaced."""
    try:
        value.encode("utf-8")
    except UnicodeEncodeError as error:
        raise CanonicalJSONError(f"{path}: string contains an unpaired surrogate") from error
