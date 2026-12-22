"""Merkle root of an entry pool, in the style of RFC 9162 (Certificate Transparency v2) §2.1.1.

A commitment carries only the root, yet the root binds the exact ordered list of entries. Each
entry becomes a leaf whose bytes hold its public ID and a hash of its private columns, so private
data never appears in a commitment but still can't be changed without changing the root. The
hashing is the Rust core's; the checks are here.
"""

from collections.abc import Mapping, Sequence

from glassbowl_draw import _engine
from glassbowl_draw.canonical import CanonicalJSONError

LEAF_PREFIX = b"\x00"
NODE_PREFIX = b"\x01"
PRIVATE_HASH_LENGTH = 64
"""Characters in a private-columns hash: SHA-256 as lowercase hex."""
_NOT_STRINGS = "entry IDs and private columns must be strings"
_SURROGATE = "an entry ID or private column contains an unpaired surrogate"


class EmptyPoolError(ValueError):
    """Raised for a pool with no entries: there is nothing to draw from or commit to."""


def entry_leaf(public_id: str, private_columns: Mapping[str, str]) -> bytes:
    """Leaf bytes for one entry: ``{"id": publicId, "private": sha256hex(canonical(private))}``.

    The public ID and every private column name and value must be strings.
    """
    if not isinstance(public_id, str):
        raise CanonicalJSONError(_NOT_STRINGS)
    return entry_leaf_from_hash(public_id, private_columns_hash(private_columns))


def private_columns_hash(private_columns: Mapping[str, str]) -> str:
    """``sha256hex(canonical(private))``: what a leaf keeps of an entry's private columns."""
    if not all(
        isinstance(key, str) and isinstance(value, str) for key, value in private_columns.items()
    ):
        raise CanonicalJSONError(_NOT_STRINGS)
    try:
        return _engine.private_columns_hash(dict(private_columns))
    except UnicodeEncodeError:
        raise CanonicalJSONError(_SURROGATE) from None


def entry_leaf_from_hash(public_id: str, private_hash: str) -> bytes:
    """The same leaf as :func:`entry_leaf`, from a stored ``private_columns_hash``: lets a pool
    root be recomputed after the private columns themselves are deleted."""
    if not isinstance(public_id, str):
        raise CanonicalJSONError(_NOT_STRINGS)
    if len(private_hash) != PRIVATE_HASH_LENGTH or not set(private_hash) <= set("0123456789abcdef"):
        raise ValueError("the private hash must be 64 lowercase hex characters")
    try:
        return _engine.entry_leaf_from_hash(public_id, private_hash)
    except UnicodeEncodeError:
        raise CanonicalJSONError(_SURROGATE) from None


def leaf_hash(leaf: bytes) -> bytes:
    """``SHA-256(0x00 ‖ leaf)``."""
    return _engine.leaf_hash(leaf)


def node_hash(left: bytes, right: bytes) -> bytes:
    """``SHA-256(0x01 ‖ left ‖ right)``, over two 32-byte hashes."""
    return _engine.node_hash(left, right)


def merkle_root(leaves: Sequence[bytes]) -> bytes:
    """Root hash over ``leaves`` in order. Raises :class:`EmptyPoolError` when there are none."""
    if not leaves:
        raise EmptyPoolError("the pool has no entries")
    return _engine.merkle_root(list(leaves))


def merkle_root_from_hashes(hashes: Sequence[bytes]) -> bytes:
    """The same root as :func:`merkle_root`, from the leaves' :func:`leaf_hash` values: a raffle
    hashes each entry's leaf once and reuses it for every pool the entry is in."""
    if not hashes:
        raise EmptyPoolError("the pool has no entries")
    return _engine.merkle_root_from_hashes(list(hashes))
