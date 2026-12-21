//! A batch: its commitment and, once revealed, its draw.

use std::collections::BTreeMap;
use std::sync::Arc;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use super::PriorWinners;
use crate::canonical::{CanonicalJsonError, CanonicalValue, canonical_json};
use crate::hex;
use crate::seed::HASH_SIZE;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum BatchStatus {
    Committed,
    Revealed,
    Voided,
}

impl BatchStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Committed => "COMMITTED",
            Self::Revealed => "REVEALED",
            Self::Voided => "VOIDED",
        }
    }
}

/// A batch commitment: the field set of spec §6 (`raffle.py` `_commitment`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Commitment {
    pub raffle_id: String,
    pub round: i64,
    pub batch: i64,
    pub pool_root: [u8; HASH_SIZE],
    pub pool_size: i64,
    pub batch_size: i64,
    pub alternates: i64,
    pub prior_winners: PriorWinners,
    pub beacon_round: i64,
    pub prev_commitment_hash: [u8; HASH_SIZE],
}

impl Commitment {
    pub fn to_canonical(&self) -> CanonicalValue {
        let s = |v: &str| CanonicalValue::Str(v.to_owned());
        let fields: BTreeMap<String, CanonicalValue> = [
            ("raffleId", s(&self.raffle_id)),
            ("round", CanonicalValue::Int(self.round)),
            ("batch", CanonicalValue::Int(self.batch)),
            ("poolRoot", s(&hex::encode(&self.pool_root))),
            ("poolSize", CanonicalValue::Int(self.pool_size)),
            ("batchSize", CanonicalValue::Int(self.batch_size)),
            ("alternates", CanonicalValue::Int(self.alternates)),
            ("priorWinners", s(self.prior_winners.as_str())),
            ("beaconRound", CanonicalValue::Int(self.beacon_round)),
            (
                "prevCommitmentHash",
                s(&hex::encode(&self.prev_commitment_hash)),
            ),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_owned(), v))
        .collect();
        CanonicalValue::Object(fields)
    }

    /// SHA-256 of this commitment's canonical JSON. Every field is already in range: events are
    /// validated, and a pool is never larger than the list.
    pub fn hash(&self) -> [u8; HASH_SIZE] {
        commitment_hash(&self.to_canonical()).expect("a commitment's fields are in range")
    }

    fn to_json(&self) -> Value {
        json!({
            "raffleId": self.raffle_id,
            "round": self.round,
            "batch": self.batch,
            "poolRoot": hex::encode(&self.pool_root),
            "poolSize": self.pool_size,
            "batchSize": self.batch_size,
            "alternates": self.alternates,
            "priorWinners": self.prior_winners.as_str(),
            "beaconRound": self.beacon_round,
            "prevCommitmentHash": hex::encode(&self.prev_commitment_hash),
        })
    }
}

/// SHA-256 of a commitment's canonical JSON.
pub fn commitment_hash(commitment: &CanonicalValue) -> Result<[u8; HASH_SIZE], CanonicalJsonError> {
    Ok(Sha256::digest(canonical_json(commitment)?).into())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Replacement {
    pub entry_id: Arc<str>,
    pub replaced_by: Arc<str>,
    pub reason: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Batch {
    pub round: i64,
    pub batch: i64,
    pub prior_winners: PriorWinners,
    /// Entry IDs in list order.
    pub pool: Arc<[Arc<str>]>,
    pub commitment: Commitment,
    pub commitment_hash: [u8; HASH_SIZE],
    pub status: BatchStatus,
    pub sequence: Vec<Arc<str>>,
    pub winners: Vec<Arc<str>>,
    pub replacements: Vec<Replacement>,
    pub void_reason: Option<String>,
}

impl Batch {
    pub fn batch_size(&self) -> i64 {
        self.commitment.batch_size
    }

    /// Whether the batch still counts: every status but voided.
    pub fn counts(&self) -> bool {
        self.status != BatchStatus::Voided
    }

    /// The batch as the vectors and the bundle write it (`raffle.py` `Batch.to_json`).
    pub fn to_json(&self) -> Value {
        let ids = |ids: &[Arc<str>]| ids.iter().map(|id| Value::from(&**id)).collect::<Vec<_>>();
        json!({
            "round": self.round,
            "batch": self.batch,
            "status": self.status.as_str(),
            "pool": ids(&self.pool),
            "commitment": self.commitment.to_json(),
            "commitmentHash": hex::encode(&self.commitment_hash),
            "sequence": ids(&self.sequence),
            "winners": ids(&self.winners),
            "replacements": self.replacements.iter().map(|r| json!({
                "entryId": &*r.entry_id,
                "replacedBy": &*r.replaced_by,
                "reason": r.reason,
            })).collect::<Vec<_>>(),
            "voidReason": self.void_reason,
        })
    }
}
