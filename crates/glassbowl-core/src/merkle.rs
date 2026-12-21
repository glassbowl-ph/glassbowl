//! Merkle root of an entry pool, in the style of RFC 9162 (Certificate Transparency v2) §2.1.1.
//!
//! A commitment carries only the root, yet the root binds the exact ordered list of entries. Each
//! entry becomes a leaf whose bytes hold its public ID and a hash of its private columns, so
//! private data never appears in a commitment but still can't be changed without changing the
//! root. Port of `merkle.py`.

use std::collections::BTreeMap;
use std::fmt;

use sha2::{Digest, Sha256};

use crate::canonical::{write_string, write_string_object};
use crate::hex;

const LEAF_PREFIX: u8 = 0x00;
const NODE_PREFIX: u8 = 0x01;
/// Characters in a private-columns hash: SHA-256 as lowercase hex.
pub const PRIVATE_HASH_LENGTH: usize = 64;

/// A pool with no entries: there is nothing to draw from or commit to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct EmptyPoolError;

impl fmt::Display for EmptyPoolError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("the pool has no entries")
    }
}

impl std::error::Error for EmptyPoolError {}

/// A stored private-columns hash that isn't 64 lowercase hex characters.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct InvalidPrivateHashError;

impl fmt::Display for InvalidPrivateHashError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("the private hash must be 64 lowercase hex characters")
    }
}

impl std::error::Error for InvalidPrivateHashError {}

/// Leaf bytes for one entry: `{"id": publicId, "private": sha256hex(canonical(private))}`.
pub fn entry_leaf(public_id: &str, private_columns: &BTreeMap<String, String>) -> Vec<u8> {
    leaf_bytes(public_id, &private_columns_hash(private_columns))
}

/// `sha256hex(canonical(private))`: what a leaf keeps of an entry's private columns.
pub fn private_columns_hash(private_columns: &BTreeMap<String, String>) -> String {
    let mut pairs: Vec<(&str, &str)> = private_columns
        .iter()
        .map(|(k, v)| (k.as_str(), v.as_str()))
        .collect();
    let mut canonical = Vec::new();
    write_string_object(&mut canonical, &mut pairs);
    hex::encode(&Sha256::digest(&canonical))
}

/// The same leaf as [`entry_leaf`], from a stored `private_columns_hash`: lets a pool root be
/// recomputed after the private columns themselves are deleted.
pub fn entry_leaf_from_hash(
    public_id: &str,
    private_hash: &str,
) -> Result<Vec<u8>, InvalidPrivateHashError> {
    if !hex::is_lowercase_hex(private_hash, PRIVATE_HASH_LENGTH) {
        return Err(InvalidPrivateHashError);
    }
    Ok(leaf_bytes(public_id, private_hash))
}

/// `{"id":…,"private":…}`: the keys are already in canonical order.
fn leaf_bytes(public_id: &str, private_hash: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(public_id.len() + private_hash.len() + 24);
    out.extend_from_slice(b"{\"id\":");
    write_string(&mut out, public_id);
    out.extend_from_slice(b",\"private\":");
    write_string(&mut out, private_hash);
    out.push(b'}');
    out
}

/// `SHA-256(0x00 ‖ leaf)`.
pub fn leaf_hash(leaf: &[u8]) -> [u8; 32] {
    Sha256::new()
        .chain_update([LEAF_PREFIX])
        .chain_update(leaf)
        .finalize()
        .into()
}

/// `SHA-256(0x01 ‖ left ‖ right)`.
pub fn node_hash(left: &[u8; 32], right: &[u8; 32]) -> [u8; 32] {
    Sha256::new()
        .chain_update([NODE_PREFIX])
        .chain_update(left)
        .chain_update(right)
        .finalize()
        .into()
}

/// Root hash over `leaves` in order.
pub fn merkle_root<L: AsRef<[u8]>>(leaves: &[L]) -> Result<[u8; 32], EmptyPoolError> {
    merkle_root_from_hashes(leaves.iter().map(|leaf| leaf_hash(leaf.as_ref())).collect())
}

/// The same root as [`merkle_root`], from the leaves' [`leaf_hash`] values: a raffle hashes each
/// entry's leaf once and reuses it for every pool the entry is in.
pub fn merkle_root_from_hashes(mut level: Vec<[u8; 32]>) -> Result<[u8; 32], EmptyPoolError> {
    if level.is_empty() {
        return Err(EmptyPoolError);
    }
    // RFC 9162 splits at the largest power of two below the size, so every left subtree is
    // perfect. Hashing pairs level by level and carrying an odd last node up unchanged builds
    // exactly those subtrees, without recursion.
    while level.len() > 1 {
        let carried = (level.len() % 2 == 1).then(|| level[level.len() - 1]);
        let mut next: Vec<[u8; 32]> = level
            .as_chunks::<2>()
            .0
            .iter()
            .map(|[left, right]| node_hash(left, right))
            .collect();
        next.extend(carried);
        level = next;
    }
    Ok(level[0])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_leaf_forms_agree() {
        let private: BTreeMap<String, String> = [
            ("name".into(), "Ana".into()),
            ("email".into(), "a@x".into()),
        ]
        .into();
        let hash = private_columns_hash(&private);
        assert_eq!(
            entry_leaf("E-1", &private),
            entry_leaf_from_hash("E-1", &hash).unwrap()
        );
    }

    #[test]
    fn a_stored_hash_must_be_lowercase_hex() {
        assert_eq!(
            entry_leaf_from_hash("E-1", &"AB".repeat(32)),
            Err(InvalidPrivateHashError)
        );
        assert_eq!(
            entry_leaf_from_hash("E-1", "ab"),
            Err(InvalidPrivateHashError)
        );
    }

    #[test]
    fn an_empty_pool_has_no_root() {
        assert_eq!(merkle_root::<Vec<u8>>(&[]), Err(EmptyPoolError));
    }
}
