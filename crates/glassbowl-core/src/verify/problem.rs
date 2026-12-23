//! What a verifier finds wrong: one code per kind of finding, with the data a host needs to say
//! it in its own words. The codes and their meaning are listed in `docs/product/verification.md`.

use serde_json::{Map, Value, json};

use crate::raffle::ErrorCode;

/// The batch a finding is about: its index in the bundle's batches (batch numbers repeat after a
/// void), its round and number, and the drand round it was locked in to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BatchRef {
    pub index: usize,
    pub round: i64,
    pub batch: i64,
    pub beacon_round: i64,
}

/// The first thing in a bundle that doesn't hold up. Variants are in the order they're checked.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Problem {
    // --- the bundle
    /// Not JSON, or not a JSON object.
    NotABundle {
        reason: &'static str,
    },
    /// `format` or `algorithm` isn't one this verifier checks.
    UnknownFormat {
        format: Value,
    },
    /// A field the checks read is missing or of the wrong type.
    Malformed,
    /// The bundle is for another event than the one named.
    WrongEvent {
        named: String,
        event: String,
        raffle_id: String,
    },
    /// The draws are for another event than the audit log.
    EventMismatch {
        event: String,
        raffle_id: String,
    },
    // --- the audit log (`position` counts records from 1)
    AuditRecordMissing {
        position: usize,
        seq: i64,
    },
    AuditLinkBroken {
        position: usize,
    },
    AuditValueInvalid {
        position: usize,
        record_type: String,
    },
    AuditRecordAltered {
        position: usize,
        record_type: String,
        expected: String,
        actual: String,
    },
    /// The last record isn't the one `upto` names (`last` is `None` for an empty log).
    AuditUptoMismatch {
        upto: i64,
        last: Option<i64>,
    },
    // --- the entry list
    EntriesFrozenTwice,
    EntriesMissing,
    EntriesFrozenAfterDraw,
    EntriesNotAsFrozen,
    EntryInvalid {
        entry_id: String,
    },
    EntryAltered {
        entry_id: String,
        expected: String,
        actual: String,
    },
    PoolRootMismatch {
        expected: String,
        actual: String,
    },
    // --- the draw log
    DrawLogLength {
        audit: usize,
        draws: usize,
    },
    DrawLogAltered {
        draw: usize,
        seq: i64,
    },
    /// The audit record at `seq` breaks a draw rule (`rule` is the algorithm's error code).
    DrawRulesBroken {
        seq: i64,
        rule: ErrorCode,
    },
    /// The draws couldn't be replayed at all (the entry list can't be set up, say).
    ReplayFailed {
        message: String,
    },
    BatchCount {
        published: usize,
        replayed: usize,
    },
    // --- one batch
    CommitmentMismatch {
        batch: BatchRef,
    },
    CommitNotLogged {
        batch: BatchRef,
    },
    CommittedLate {
        batch: BatchRef,
    },
    /// The batch's own `round` and `batch` aren't the replayed batch's at its position.
    BatchNumberMismatch {
        batch: BatchRef,
        published_round: i64,
        published_batch: i64,
    },
    StatusMismatch {
        batch: BatchRef,
        published: String,
        replayed: String,
    },
    /// `position` (from 1) is the first winner that differs.
    WinnersMismatch {
        batch: BatchRef,
        position: usize,
        published: Vec<String>,
        replayed: Vec<String>,
    },
    RedrawsMismatch {
        batch: BatchRef,
    },
    RevealedEarly {
        batch: BatchRef,
    },
    BeaconCopyWrongRound {
        batch: BatchRef,
        copy_round: i64,
    },
    BeaconSignatureNotDrands {
        batch: BatchRef,
    },
    BeaconUnconfirmed {
        batch: BatchRef,
    },
    /// `used` is the randomness the reveal used; `drand` is drand's for the round.
    RandomnessMismatch {
        batch: BatchRef,
        used: String,
        drand: String,
    },
}

impl Problem {
    pub fn code(&self) -> &'static str {
        match self {
            Self::NotABundle { .. } => "NOT_A_BUNDLE",
            Self::UnknownFormat { .. } => "UNKNOWN_FORMAT",
            Self::Malformed => "MALFORMED",
            Self::WrongEvent { .. } => "WRONG_EVENT",
            Self::EventMismatch { .. } => "EVENT_MISMATCH",
            Self::AuditRecordMissing { .. } => "AUDIT_RECORD_MISSING",
            Self::AuditLinkBroken { .. } => "AUDIT_LINK_BROKEN",
            Self::AuditValueInvalid { .. } => "AUDIT_VALUE_INVALID",
            Self::AuditRecordAltered { .. } => "AUDIT_RECORD_ALTERED",
            Self::AuditUptoMismatch { .. } => "AUDIT_UPTO_MISMATCH",
            Self::EntriesFrozenTwice => "ENTRIES_FROZEN_TWICE",
            Self::EntriesMissing => "ENTRIES_MISSING",
            Self::EntriesFrozenAfterDraw => "ENTRIES_FROZEN_AFTER_DRAW",
            Self::EntriesNotAsFrozen => "ENTRIES_NOT_AS_FROZEN",
            Self::EntryInvalid { .. } => "ENTRY_INVALID",
            Self::EntryAltered { .. } => "ENTRY_ALTERED",
            Self::PoolRootMismatch { .. } => "POOL_ROOT_MISMATCH",
            Self::DrawLogLength { .. } => "DRAW_LOG_LENGTH",
            Self::DrawLogAltered { .. } => "DRAW_LOG_ALTERED",
            Self::DrawRulesBroken { .. } => "DRAW_RULES_BROKEN",
            Self::ReplayFailed { .. } => "REPLAY_FAILED",
            Self::BatchCount { .. } => "BATCH_COUNT_MISMATCH",
            Self::CommitmentMismatch { .. } => "COMMITMENT_MISMATCH",
            Self::CommitNotLogged { .. } => "COMMIT_NOT_LOGGED",
            Self::CommittedLate { .. } => "COMMITTED_LATE",
            Self::BatchNumberMismatch { .. } => "BATCH_NUMBER_MISMATCH",
            Self::StatusMismatch { .. } => "STATUS_MISMATCH",
            Self::WinnersMismatch { .. } => "WINNERS_MISMATCH",
            Self::RedrawsMismatch { .. } => "REDRAWS_MISMATCH",
            Self::RevealedEarly { .. } => "REVEALED_EARLY",
            Self::BeaconCopyWrongRound { .. } => "BEACON_COPY_WRONG_ROUND",
            Self::BeaconSignatureNotDrands { .. } => "BEACON_SIGNATURE_NOT_DRANDS",
            Self::BeaconUnconfirmed { .. } => "BEACON_UNCONFIRMED",
            Self::RandomnessMismatch { .. } => "RANDOMNESS_MISMATCH",
        }
    }

    /// The batch the finding is about, if it's about one.
    pub fn batch(&self) -> Option<&BatchRef> {
        match self {
            Self::CommitmentMismatch { batch }
            | Self::CommitNotLogged { batch }
            | Self::CommittedLate { batch }
            | Self::BatchNumberMismatch { batch, .. }
            | Self::StatusMismatch { batch, .. }
            | Self::WinnersMismatch { batch, .. }
            | Self::RedrawsMismatch { batch }
            | Self::RevealedEarly { batch }
            | Self::BeaconCopyWrongRound { batch, .. }
            | Self::BeaconSignatureNotDrands { batch }
            | Self::BeaconUnconfirmed { batch }
            | Self::RandomnessMismatch { batch, .. } => Some(batch),
            _ => None,
        }
    }

    /// The index of the batch it's about: the verdict's `at`.
    pub fn at(&self) -> Option<usize> {
        self.batch().map(|b| b.index)
    }

    /// `{"code", "at", …data}`, with the batch's `round`, `batch` and `beaconRound` when it's
    /// about one, for hosts that word the finding.
    pub fn to_json(&self) -> Value {
        let data = match self {
            Self::NotABundle { reason } => json!({ "reason": reason }),
            Self::UnknownFormat { format } => json!({ "format": format }),
            Self::WrongEvent {
                named,
                event,
                raffle_id,
            } => {
                json!({ "named": named, "event": event, "raffleId": raffle_id })
            }
            Self::EventMismatch { event, raffle_id } => {
                json!({ "event": event, "raffleId": raffle_id })
            }
            Self::AuditRecordMissing { position, seq } => {
                json!({ "position": position, "seq": seq })
            }
            Self::AuditLinkBroken { position } => json!({ "position": position }),
            Self::AuditValueInvalid {
                position,
                record_type,
            } => {
                json!({ "position": position, "type": record_type })
            }
            Self::AuditRecordAltered {
                position,
                record_type,
                expected,
                actual,
            } => json!({
                "position": position, "type": record_type, "expected": expected, "actual": actual,
            }),
            Self::AuditUptoMismatch { upto, last } => json!({ "upto": upto, "last": last }),
            Self::EntryInvalid { entry_id } => json!({ "entryId": entry_id }),
            Self::EntryAltered {
                entry_id,
                expected,
                actual,
            } => {
                json!({ "entryId": entry_id, "expected": expected, "actual": actual })
            }
            Self::PoolRootMismatch { expected, actual } => {
                json!({ "expected": expected, "actual": actual })
            }
            Self::DrawLogLength { audit, draws } => json!({ "audit": audit, "draws": draws }),
            Self::DrawLogAltered { draw, seq } => json!({ "draw": draw, "seq": seq }),
            Self::DrawRulesBroken { seq, rule } => json!({ "seq": seq, "rule": rule.as_str() }),
            Self::ReplayFailed { message } => json!({ "message": message }),
            Self::BatchCount {
                published,
                replayed,
            } => {
                json!({ "published": published, "replayed": replayed })
            }
            Self::BatchNumberMismatch {
                published_round,
                published_batch,
                ..
            } => {
                json!({ "publishedRound": published_round, "publishedBatch": published_batch })
            }
            Self::StatusMismatch {
                published,
                replayed,
                ..
            } => {
                json!({ "published": published, "replayed": replayed })
            }
            Self::WinnersMismatch {
                position,
                published,
                replayed,
                ..
            } => {
                json!({ "position": position, "published": published, "replayed": replayed })
            }
            Self::BeaconCopyWrongRound { copy_round, .. } => json!({ "copyRound": copy_round }),
            Self::RandomnessMismatch { used, drand, .. } => json!({ "used": used, "drand": drand }),
            _ => json!({}),
        };
        let mut out = Map::new();
        out.insert("code".into(), self.code().into());
        out.insert("at".into(), self.at().into());
        if let Some(b) = self.batch() {
            out.insert("round".into(), b.round.into());
            out.insert("batch".into(), b.batch.into());
            out.insert("beaconRound".into(), b.beacon_round.into());
        }
        if let Value::Object(data) = data {
            out.extend(data);
        }
        Value::Object(out)
    }
}
