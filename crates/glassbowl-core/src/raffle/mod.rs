//! Batch commitments and the replay of a whole raffle from its event log. Port of `raffle.py`.
//!
//! Replay is how the server builds each commitment and how a verifier checks a published raffle:
//! both feed the same frozen entry list and the same events in, and must get the same pools,
//! roots, commitments and winners out.
//!
//! Events, in log order:
//!
//! - `commit`: commit to batch `k` of round `R` against a future drand round.
//! - `reveal`: the drand round's randomness is out; the batch's winners follow.
//! - `redraw`: replace one winner of the latest batch with its next alternate.
//! - `disqualify`: remove an entry from the pool for the rest of a round.
//! - `void`: cancel the most recent batch that isn't voided yet. Its winners and replacements
//!   stop counting. Voiding a whole round means voiding its batches from the last one back.
//!
//! Pool rules: the pool for a batch is the frozen list in order, minus the round's winners and
//! replaced entries so far, minus entries disqualified for the round, and, when the round's
//! `priorWinners` is `EXCLUDE`, minus the final winners of earlier rounds. Voided batches count
//! for nothing. Every commitment, voided or not, is chained through `prevCommitmentHash`.

mod batch;
mod event;
mod replay;

use std::fmt;

pub use batch::{Batch, BatchStatus, Commitment, Replacement, commitment_hash};
pub use event::{
    Commit, Disqualify, Event, PriorWinners, Redraw, Reveal, Void, parse_event, validate_event,
};
pub use replay::{Entry, EntryPrivate, RaffleError, RaffleSetupError, Replay, replay, replay_json};

/// Why an event was refused. The codes are part of the algorithm (spec §9); vectors name them.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ErrorCode {
    InvalidEvent,
    OutOfSequence,
    BeaconRoundNotLater,
    InconsistentRoundSettings,
    PoolTooSmall,
    UnknownEntry,
    NotAWinner,
    AlreadyWon,
    AlternatesExhausted,
}

impl ErrorCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InvalidEvent => "INVALID_EVENT",
            Self::OutOfSequence => "OUT_OF_SEQUENCE",
            Self::BeaconRoundNotLater => "BEACON_ROUND_NOT_LATER",
            Self::InconsistentRoundSettings => "INCONSISTENT_ROUND_SETTINGS",
            Self::PoolTooSmall => "POOL_TOO_SMALL",
            Self::UnknownEntry => "UNKNOWN_ENTRY",
            Self::NotAWinner => "NOT_A_WINNER",
            Self::AlreadyWon => "ALREADY_WON",
            Self::AlternatesExhausted => "ALTERNATES_EXHAUSTED",
        }
    }
}

impl fmt::Display for ErrorCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// An event that the raffle's history doesn't allow. `event_index` is 0-based, counted over the
/// whole log, and set once the event is applied as part of a log.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReplayError {
    pub code: ErrorCode,
    pub message: String,
    pub event_index: Option<usize>,
}

impl ReplayError {
    pub(crate) fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            event_index: None,
        }
    }

    pub(crate) fn invalid(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::InvalidEvent, message)
    }
}

impl fmt::Display for ReplayError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if let Some(index) = self.event_index {
            write!(f, "event {index}: ")?;
        }
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for ReplayError {}
