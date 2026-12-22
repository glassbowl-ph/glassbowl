"""Seed derivation for a batch draw.

Kept apart from sampling on purpose: a different seed source (for example an offline mode) can
replace this function without touching how winners are drawn from a seed.
"""

import hashlib

from glassbowl_draw import ALGORITHM

HASH_SIZE = 32


def derive_seed(beacon_randomness: bytes, commitment_hash: bytes) -> bytes:
    """``SHA-256("glassbowl-draw/v1" ‖ beaconRandomness ‖ commitmentHash)``, both inputs 32 bytes.

    ``beacon_randomness`` is the drand round's randomness; ``commitment_hash`` is the SHA-256 of
    the batch commitment's canonical JSON.
    """
    inputs = {"beacon_randomness": beacon_randomness, "commitment_hash": commitment_hash}
    for name, value in inputs.items():
        if len(value) != HASH_SIZE:
            raise ValueError(f"{name} must be {HASH_SIZE} bytes, got {len(value)}")
    return hashlib.sha256(ALGORITHM.encode("ascii") + beacon_randomness + commitment_hash).digest()
