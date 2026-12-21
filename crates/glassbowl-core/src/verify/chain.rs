//! The audit log's hash chain: `hash_n = SHA-256(prevHash ‖ JCS({eventId, seq, type, at,
//! payload}))`, as the server's `audit/chain.py` defines it (`verify.py` `_check_chain`).

use sha2::{Digest, Sha256};

use super::bundle::Bundle;
use super::problem::Problem;
use crate::canonical::{CanonicalValue, canonical_json};
use crate::hex;

const GENESIS: &str = "0000000000000000000000000000000000000000000000000000000000000000";

pub fn check_chain(bundle: &Bundle) -> Result<(), Problem> {
    let mut previous = GENESIS;
    for (i, record) in bundle.audit.iter().enumerate() {
        let position = i + 1;
        if record.seq != position as i64 {
            return Err(Problem::AuditRecordMissing {
                position,
                seq: record.seq,
            });
        }
        if record.prev_hash != previous {
            return Err(Problem::AuditLinkBroken { position });
        }
        let invalid = || Problem::AuditValueInvalid {
            position,
            record_type: record.record_type.to_owned(),
        };
        let payload = CanonicalValue::try_from(&serde_json::Value::Object(record.payload.clone()))
            .map_err(|_| invalid())?;
        let body = CanonicalValue::Object(
            [
                ("eventId", CanonicalValue::Str(bundle.event.to_owned())),
                ("seq", CanonicalValue::Int(record.seq)),
                ("type", CanonicalValue::Str(record.record_type.to_owned())),
                ("at", CanonicalValue::Str(record.at.to_owned())),
                ("payload", payload),
            ]
            .map(|(k, v)| (k.to_owned(), v))
            .into(),
        );
        let encoded = canonical_json(&body).map_err(|_| invalid())?;
        // `previous` is genesis or a hash this loop computed: always lowercase hex.
        let previous_bytes = hex::decode(previous).expect("a hash this loop checked");
        let hashed = hex::encode(
            &Sha256::new()
                .chain_update(previous_bytes)
                .chain_update(encoded)
                .finalize(),
        );
        if hashed != record.hash {
            return Err(Problem::AuditRecordAltered {
                position,
                record_type: record.record_type.to_owned(),
                expected: hashed,
                actual: record.hash.to_owned(),
            });
        }
        previous = record.hash;
    }
    let last = bundle.audit.last().map(|r| r.seq);
    if last != Some(bundle.upto) {
        return Err(Problem::AuditUptoMismatch {
            upto: bundle.upto,
            last,
        });
    }
    Ok(())
}
