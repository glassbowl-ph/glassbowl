//! Seed derivation for a batch draw.
//!
//! Kept apart from sampling on purpose: a different seed source (for example an offline mode) can
//! replace this function without touching how winners are drawn from a seed. Port of `seed.py`.

use sha2::{Digest, Sha256};

use crate::ALGORITHM;

/// Bytes in every hash the algorithm uses (SHA-256).
pub const HASH_SIZE: usize = 32;

/// `SHA-256("glassbowl-draw/v1" ‖ beaconRandomness ‖ commitmentHash)`.
///
/// `beacon_randomness` is the drand round's randomness; `commitment_hash` is the SHA-256 of the
/// batch commitment's canonical JSON. Both are 32 bytes by type.
pub fn derive_seed(
    beacon_randomness: &[u8; HASH_SIZE],
    commitment_hash: &[u8; HASH_SIZE],
) -> [u8; HASH_SIZE] {
    Sha256::new()
        .chain_update(ALGORITHM.as_bytes())
        .chain_update(beacon_randomness)
        .chain_update(commitment_hash)
        .finalize()
        .into()
}
