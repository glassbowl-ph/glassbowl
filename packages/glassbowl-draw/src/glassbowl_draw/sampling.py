"""Turning a seed into an ordering of the pool, without bias.

1. Stream: block ``i`` is ``HMAC-SHA256(key=seed, msg=u64be(i))`` for i = 0, 1, 2…; each block is
   read as four big-endian u64 values.
2. ``uniform(n)``: take the next u64 ``x``; reject it and take another while
   ``x >= 2**64 - (2**64 mod n)``; return ``x mod n``. Rejection removes modulo bias.
3. Order: a partial Fisher-Yates shuffle over the pool in leaf order. For position p = 0, 1, …:
   ``j = p + uniform(len - p)``, swap p and j, emit the entry at p. Positions are produced lazily,
   so drawing k winners consumes only what k positions need.

The stream, ``uniform`` and ``first_positions`` are the Rust core's.
"""

from collections.abc import Iterator, Sequence
from typing import Protocol

from glassbowl_draw import _engine

U64_RANGE = 2**64


class U64Source(Protocol):
    """Anything that yields unsigned 64-bit integers on demand."""

    def next_u64(self) -> int: ...


RandomStream = _engine.RandomStream
"""The HMAC-SHA256 counter stream for one seed: ``next_block()`` and ``next_u64()``."""


def uniform(source: U64Source, n: int) -> int:
    """A uniformly distributed integer in ``[0, n)``, by rejection sampling."""
    if not 1 <= n < U64_RANGE:
        raise ValueError(f"n must be at least 1 and below 2**64, got {n}")
    return _engine.uniform(source, n)


def draw_order[T](pool: Sequence[T], source: U64Source) -> Iterator[T]:
    """Yield the pool's entries in drawn order, lazily (partial Fisher-Yates)."""
    order = list(pool)
    for position in range(len(order)):
        chosen = position + uniform(source, len(order) - position)
        order[position], order[chosen] = order[chosen], order[position]
        yield order[position]


def first_positions(seed: bytes, pool_size: int, count: int) -> list[int]:
    """Leaf indices of the first ``count`` drawn positions of a pool of ``pool_size`` entries."""
    if not 0 <= count <= pool_size:
        raise ValueError(f"count must be between 0 and {pool_size}, got {count}")
    return _engine.first_positions(seed, pool_size, count)
