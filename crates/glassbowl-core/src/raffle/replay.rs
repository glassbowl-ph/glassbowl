//! Replaying an event log over the frozen entry list.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt;
use std::sync::Arc;

use serde_json::Value;

use super::batch::{Batch, BatchStatus, Commitment, Replacement};
use super::event::{
    Commit, Disqualify, Event, PriorWinners, Redraw, Reveal, Void, parse_event, validate_event,
};
use super::{ErrorCode, ReplayError};
use crate::merkle::{entry_leaf, entry_leaf_from_hash, leaf_hash, merkle_root_from_hashes};
use crate::sampling::first_positions;
use crate::seed::{HASH_SIZE, derive_seed};

/// The `prevCommitmentHash` of a raffle's first commitment.
const GENESIS_HASH: [u8; HASH_SIZE] = [0; HASH_SIZE];

/// What a leaf keeps of an entry's private columns: the columns, or once those are deleted, the
/// `private_columns_hash` they had. Both give the same Merkle leaf.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EntryPrivate {
    Columns(BTreeMap<String, String>),
    Hash(String),
}

/// One row of the frozen list.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    pub id: String,
    pub private: EntryPrivate,
}

impl Entry {
    /// An entry in its JSON form: `{"id", "private": {…}}` or `{"id", "privateHash"}`.
    pub fn from_json(value: &Value) -> Result<Self, RaffleSetupError> {
        let bad = || RaffleSetupError::InvalidEntry(value.to_string());
        let object = value.as_object().ok_or_else(bad)?;
        let id = object
            .get("id")
            .and_then(Value::as_str)
            .ok_or_else(bad)?
            .to_owned();
        let private = match (object.get("private"), object.get("privateHash")) {
            (Some(Value::Object(columns)), None) => EntryPrivate::Columns(
                columns
                    .iter()
                    .map(|(k, v)| Some((k.clone(), v.as_str()?.to_owned())))
                    .collect::<Option<_>>()
                    .ok_or_else(bad)?,
            ),
            (None, Some(Value::String(hash))) => EntryPrivate::Hash(hash.clone()),
            _ => return Err(bad()),
        };
        Ok(Self { id, private })
    }

    fn leaf_hash(&self) -> Result<[u8; HASH_SIZE], RaffleSetupError> {
        let leaf = match &self.private {
            EntryPrivate::Columns(columns) => entry_leaf(&self.id, columns),
            EntryPrivate::Hash(hash) => entry_leaf_from_hash(&self.id, hash)
                .map_err(|_| RaffleSetupError::InvalidPrivateHash(self.id.clone()))?,
        };
        Ok(leaf_hash(&leaf))
    }
}

/// An entry list that can't be replayed at all.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RaffleSetupError {
    DuplicateEntryId(String),
    InvalidPrivateHash(String),
    InvalidEntry(String),
}

impl fmt::Display for RaffleSetupError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            // The reference's words (`raffle.py`, `raffle.ts`): verifiers print them as they are.
            Self::DuplicateEntryId(_) => f.write_str("entry IDs must be unique"),
            Self::InvalidPrivateHash(id) => {
                write!(
                    f,
                    "entry {id:?}: the private hash must be 64 lowercase hex characters"
                )
            }
            Self::InvalidEntry(json) => write!(f, "not an entry: {json}"),
        }
    }
}

impl std::error::Error for RaffleSetupError {}

/// Why a replay stopped: its setup, or an event.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RaffleError {
    Setup(RaffleSetupError),
    Replay(ReplayError),
}

impl fmt::Display for RaffleError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Setup(e) => e.fmt(f),
            Self::Replay(e) => e.fmt(f),
        }
    }
}

impl std::error::Error for RaffleError {}

impl From<RaffleSetupError> for RaffleError {
    fn from(e: RaffleSetupError) -> Self {
        Self::Setup(e)
    }
}

impl From<ReplayError> for RaffleError {
    fn from(e: ReplayError) -> Self {
        Self::Replay(e)
    }
}

/// Replay `events` over the frozen `entries` and return every batch, in commit order.
pub fn replay(
    raffle_id: &str,
    entries: &[Entry],
    events: &[Event],
) -> Result<Vec<Batch>, RaffleError> {
    let mut state = Replay::new(raffle_id, entries)?;
    state.extend(events)?;
    Ok(state.raffle.batches)
}

/// Replay an event log in its JSON form. Each event is parsed just before it is applied, so a
/// malformed event stops replay at its own index, exactly like an event that breaks a rule.
pub fn replay_json(
    raffle_id: &str,
    entries: &[Entry],
    events: &[Value],
) -> Result<Vec<Batch>, RaffleError> {
    let mut state = Replay::new(raffle_id, entries)?;
    state.extend_json(events)?;
    Ok(state.raffle.batches)
}

/// A raffle replayed so far, which can be extended with more of its log: a server that keeps one
/// per raffle applies only the events logged since, and gets the same batches as replaying the
/// whole log. Clone it to get an independent replay to extend. An event that fails leaves the
/// replay part-way through it: start again from a clone taken before.
#[derive(Clone, Debug)]
pub struct Replay {
    raffle: Raffle,
    applied: usize,
}

impl Replay {
    /// The raffle ID needs no check here: any Rust string is valid canonical JSON.
    pub fn new(raffle_id: &str, entries: &[Entry]) -> Result<Self, RaffleSetupError> {
        Ok(Self {
            raffle: Raffle::new(raffle_id, entries)?,
            applied: 0,
        })
    }

    /// How many events have been applied.
    pub fn applied(&self) -> usize {
        self.applied
    }

    pub fn batches(&self) -> &[Batch] {
        &self.raffle.batches
    }

    /// An entry's position in the frozen list, for hosts that hand pools back as positions.
    pub fn entry_position(&self, id: &str) -> Option<usize> {
        self.raffle.list.index.get(id).copied()
    }

    pub fn apply(&mut self, event: &Event) -> Result<(), ReplayError> {
        self.raffle.apply(event).map_err(|e| self.at_index(e))?;
        self.applied += 1;
        Ok(())
    }

    /// Apply one event in its JSON form, parsed just before it is applied.
    pub fn apply_json(&mut self, event: &Value) -> Result<(), ReplayError> {
        let event = parse_event(event).map_err(|e| self.at_index(e))?;
        self.apply(&event)
    }

    pub fn extend(&mut self, events: &[Event]) -> Result<(), ReplayError> {
        events.iter().try_for_each(|event| self.apply(event))
    }

    pub fn extend_json(&mut self, events: &[Value]) -> Result<(), ReplayError> {
        events.iter().try_for_each(|event| self.apply_json(event))
    }

    fn at_index(&self, error: ReplayError) -> ReplayError {
        ReplayError {
            event_index: Some(self.applied),
            ..error
        }
    }
}

/// The frozen entry list: IDs in list order, and each one's position and leaf hash. It never
/// changes once built, so clones of a replay share it.
#[derive(Debug)]
struct FrozenList {
    ids: Vec<Arc<str>>,
    index: HashMap<Arc<str>, usize>,
    leaf_hashes: Vec<[u8; HASH_SIZE]>,
}

#[derive(Clone, Debug)]
struct Raffle {
    raffle_id: String,
    list: Arc<FrozenList>,
    batches: Vec<Batch>,
    /// Disqualified entries per round. Only looked up, never iterated into output.
    disqualified: HashMap<i64, HashSet<Arc<str>>>,
}

impl Raffle {
    fn new(raffle_id: &str, entries: &[Entry]) -> Result<Self, RaffleSetupError> {
        let mut index = HashMap::with_capacity(entries.len());
        let mut ids = Vec::with_capacity(entries.len());
        for (i, entry) in entries.iter().enumerate() {
            let id: Arc<str> = Arc::from(entry.id.as_str());
            if index.insert(Arc::clone(&id), i).is_some() {
                return Err(RaffleSetupError::DuplicateEntryId(entry.id.clone()));
            }
            ids.push(id);
        }
        let leaf_hashes = entries
            .iter()
            .map(Entry::leaf_hash)
            .collect::<Result<_, _>>()?;
        Ok(Self {
            raffle_id: raffle_id.to_owned(),
            list: Arc::new(FrozenList {
                ids,
                index,
                leaf_hashes,
            }),
            batches: Vec::new(),
            disqualified: HashMap::new(),
        })
    }

    fn apply(&mut self, event: &Event) -> Result<(), ReplayError> {
        validate_event(event)?; // an event's own values first, then the rules against history
        match event {
            Event::Commit(e) => self.commit(e),
            Event::Reveal(e) => self.reveal(e),
            Event::Redraw(e) => self.redraw(e),
            Event::Disqualify(e) => self.disqualify(e),
            Event::Void(e) => self.void(e),
        }
    }

    // -- state helpers

    fn counting(&self) -> impl Iterator<Item = &Batch> {
        self.batches.iter().filter(|b| b.counts())
    }

    fn current_round(&self) -> i64 {
        self.counting().map(|b| b.round).max().unwrap_or(0)
    }

    fn pool_for(&self, round: i64, prior_winners: PriorWinners) -> Vec<usize> {
        let mut excluded: HashSet<&str> = HashSet::new();
        for b in self.counting() {
            if b.round == round {
                excluded.extend(b.winners.iter().map(|id| &**id));
                excluded.extend(b.replacements.iter().map(|r| &*r.entry_id));
            } else if prior_winners == PriorWinners::Exclude && b.round < round {
                excluded.extend(b.winners.iter().map(|id| &**id));
            }
        }
        if let Some(out) = self.disqualified.get(&round) {
            excluded.extend(out.iter().map(|id| &**id));
        }
        let ids = &self.list.ids;
        (0..ids.len())
            .filter(|&i| !excluded.contains(&*ids[i]))
            .collect()
    }

    fn latest_index(
        &self,
        round: i64,
        batch: i64,
        counting_only: bool,
    ) -> Result<usize, ReplayError> {
        let found = self
            .batches
            .iter()
            .enumerate()
            .rev()
            .find(|(_, b)| !counting_only || b.counts())
            .filter(|(_, b)| (b.round, b.batch) == (round, batch));
        found.map(|(i, _)| i).ok_or_else(|| {
            ReplayError::new(
                ErrorCode::OutOfSequence,
                format!("round {round} batch {batch} is not the latest batch"),
            )
        })
    }

    // -- events

    fn commit(&mut self, event: &Commit) -> Result<(), ReplayError> {
        self.check_can_commit(event)?;
        let pool = self.pool_for(event.round, event.prior_winners);
        if (pool.len() as i64) < event.batch_size {
            return Err(ReplayError::new(
                ErrorCode::PoolTooSmall,
                format!(
                    "{} eligible entries for a batch of {}",
                    pool.len(),
                    event.batch_size
                ),
            ));
        }
        let prev_commitment_hash = self
            .batches
            .last()
            .map_or(GENESIS_HASH, |b| b.commitment_hash);
        let pool_root =
            merkle_root_from_hashes(pool.iter().map(|&i| self.list.leaf_hashes[i]).collect())
                .expect("a batch size of at least 1 means a non-empty pool");
        let commitment = Commitment {
            raffle_id: self.raffle_id.clone(),
            round: event.round,
            batch: event.batch,
            pool_root,
            pool_size: pool.len() as i64,
            batch_size: event.batch_size,
            alternates: event.alternates,
            prior_winners: event.prior_winners,
            beacon_round: event.beacon_round,
            prev_commitment_hash,
        };
        let commitment_hash = commitment.hash();
        self.batches.push(Batch {
            round: event.round,
            batch: event.batch,
            prior_winners: event.prior_winners,
            pool: pool
                .iter()
                .map(|&i| Arc::clone(&self.list.ids[i]))
                .collect(),
            commitment,
            commitment_hash,
            status: BatchStatus::Committed,
            sequence: Vec::new(),
            winners: Vec::new(),
            replacements: Vec::new(),
            void_reason: None,
        });
        Ok(())
    }

    /// The sequencing rules a commit must meet before its pool is worked out, in the reference's
    /// order (the order decides which code an event that breaks two rules gets).
    fn check_can_commit(&self, event: &Commit) -> Result<(), ReplayError> {
        if self
            .batches
            .last()
            .is_some_and(|b| b.status == BatchStatus::Committed)
        {
            return Err(ReplayError::new(
                ErrorCode::OutOfSequence,
                "the previous batch must be revealed or voided first",
            ));
        }
        let current = self.current_round();
        let in_current = self.counting().filter(|b| b.round == current).count() as i64;
        let allowed: &[(i64, i64)] = if current > 0 {
            &[(current, in_current + 1), (current + 1, 1)]
        } else {
            &[(1, 1)]
        };
        if !allowed.contains(&(event.round, event.batch)) {
            return Err(ReplayError::new(
                ErrorCode::OutOfSequence,
                format!(
                    "expected one of {allowed:?}, got ({}, {})",
                    event.round, event.batch
                ),
            ));
        }
        if let Some(b) = self
            .counting()
            .find(|b| b.round == event.round && b.prior_winners != event.prior_winners)
        {
            return Err(ReplayError::new(
                ErrorCode::InconsistentRoundSettings,
                format!(
                    "round {} already uses priorWinners {}",
                    event.round,
                    b.prior_winners.as_str()
                ),
            ));
        }
        if let Some(previous) = self.batches.last() {
            let previous_round = previous.commitment.beacon_round;
            if event.beacon_round <= previous_round {
                return Err(ReplayError::new(
                    ErrorCode::BeaconRoundNotLater,
                    format!(
                        "beacon round {} is not after {previous_round}",
                        event.beacon_round
                    ),
                ));
            }
        }
        Ok(())
    }

    fn reveal(&mut self, event: &Reveal) -> Result<(), ReplayError> {
        let i = self.latest_index(event.round, event.batch, false)?;
        let batch = &mut self.batches[i];
        if batch.status != BatchStatus::Committed {
            return Err(ReplayError::new(
                ErrorCode::OutOfSequence,
                "the batch is not awaiting its beacon",
            ));
        }
        // batch_size and alternates are each at most 2^53 - 1, so their sum fits an i64.
        let wanted = batch.commitment.batch_size + batch.commitment.alternates;
        let length = batch
            .pool
            .len()
            .min(usize::try_from(wanted).unwrap_or(usize::MAX));
        let seed = derive_seed(&event.beacon_randomness, &batch.commitment_hash);
        let positions =
            first_positions(&seed, batch.pool.len(), length).expect("length <= pool size");
        batch.sequence = positions
            .into_iter()
            .map(|p| Arc::clone(&batch.pool[p]))
            .collect();
        batch.winners = batch.sequence[..batch.commitment.batch_size as usize].to_vec();
        batch.status = BatchStatus::Revealed;
        Ok(())
    }

    fn redraw(&mut self, event: &Redraw) -> Result<(), ReplayError> {
        let i = self.latest_index(event.round, event.batch, false)?;
        let batch = &mut self.batches[i];
        if batch.status != BatchStatus::Revealed {
            return Err(ReplayError::new(
                ErrorCode::OutOfSequence,
                "only a revealed batch can be redrawn",
            ));
        }
        let Some(slot) = batch.winners.iter().position(|w| **w == *event.entry_id) else {
            return Err(ReplayError::new(
                ErrorCode::NotAWinner,
                format!("{} is not a winner", event.entry_id),
            ));
        };
        let next_position = batch.commitment.batch_size as usize + batch.replacements.len();
        let Some(replacement) = batch.sequence.get(next_position).cloned() else {
            return Err(ReplayError::new(
                ErrorCode::AlternatesExhausted,
                "no alternates left: void the batch instead",
            ));
        };
        let replaced = std::mem::replace(&mut batch.winners[slot], Arc::clone(&replacement));
        batch.replacements.push(Replacement {
            entry_id: replaced,
            replaced_by: replacement,
            reason: event.reason.clone(),
        });
        Ok(())
    }

    fn disqualify(&mut self, event: &Disqualify) -> Result<(), ReplayError> {
        let Some(&i) = self.list.index.get(event.entry_id.as_str()) else {
            return Err(ReplayError::new(
                ErrorCode::UnknownEntry,
                format!("no entry {:?}", event.entry_id),
            ));
        };
        if event.round < self.current_round() {
            return Err(ReplayError::new(
                ErrorCode::OutOfSequence,
                format!("round {} is over", event.round),
            ));
        }
        let id = &self.list.ids[i];
        if self
            .counting()
            .any(|b| b.round == event.round && b.winners.contains(id))
        {
            return Err(ReplayError::new(
                ErrorCode::AlreadyWon,
                format!("{} already won: redraw it instead", event.entry_id),
            ));
        }
        self.disqualified
            .entry(event.round)
            .or_default()
            .insert(Arc::clone(id));
        Ok(())
    }

    fn void(&mut self, event: &Void) -> Result<(), ReplayError> {
        let i = self.latest_index(event.round, event.batch, true)?;
        let batch = &mut self.batches[i];
        batch.status = BatchStatus::Voided;
        batch.void_reason = Some(event.reason.clone());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: &str) -> Entry {
        Entry {
            id: id.into(),
            private: EntryPrivate::Columns([("n".into(), id.into())].into()),
        }
    }

    #[test]
    fn duplicate_ids_are_refused() {
        let error = Replay::new("r", &[entry("a"), entry("a")]).unwrap_err();
        assert_eq!(error, RaffleSetupError::DuplicateEntryId("a".into()));
    }

    #[test]
    fn a_bad_stored_hash_is_refused() {
        let bad = Entry {
            id: "a".into(),
            private: EntryPrivate::Hash("AB".repeat(32)),
        };
        assert_eq!(
            Replay::new("r", &[bad]).unwrap_err(),
            RaffleSetupError::InvalidPrivateHash("a".into())
        );
    }

    #[test]
    fn entries_with_only_a_private_hash_replay_identically() {
        let entries: Vec<Entry> = (0..20).map(|i| entry(&format!("E-{i}"))).collect();
        let hashed: Vec<Entry> = entries
            .iter()
            .map(|e| {
                let EntryPrivate::Columns(c) = &e.private else {
                    unreachable!()
                };
                Entry {
                    id: e.id.clone(),
                    private: EntryPrivate::Hash(crate::merkle::private_columns_hash(c)),
                }
            })
            .collect();
        let events = [
            Event::Commit(Commit {
                round: 1,
                batch: 1,
                batch_size: 3,
                alternates: 2,
                prior_winners: PriorWinners::Exclude,
                beacon_round: 10,
            }),
            Event::Reveal(Reveal {
                round: 1,
                batch: 1,
                beacon_randomness: [7; 32],
            }),
        ];
        assert_eq!(
            replay("r", &entries, &events).unwrap(),
            replay("r", &hashed, &events).unwrap()
        );
    }

    #[test]
    fn an_event_built_directly_is_validated_too() {
        let mut state = Replay::new("r", &[entry("a")]).unwrap();
        let bad = Event::Commit(Commit {
            round: 0,
            batch: 1,
            batch_size: 1,
            alternates: 0,
            prior_winners: PriorWinners::Exclude,
            beacon_round: 1,
        });
        let error = state.apply(&bad).unwrap_err();
        assert_eq!(
            (error.code, error.event_index),
            (ErrorCode::InvalidEvent, Some(0))
        );
    }

    #[test]
    fn a_clone_shares_the_list_and_extends_on_its_own() {
        let entries: Vec<Entry> = (0..5).map(|i| entry(&format!("E-{i}"))).collect();
        let mut original = Replay::new("r", &entries).unwrap();
        let commit = serde_json::json!({"type": "commit", "round": 1, "batch": 1, "batchSize": 1,
            "alternates": 0, "priorWinners": "EXCLUDE", "beaconRound": 10});
        original.apply_json(&commit).unwrap();
        let mut copy = original.clone();
        assert!(Arc::ptr_eq(&original.raffle.list, &copy.raffle.list));
        copy.apply_json(
            &serde_json::json!({"type": "reveal", "round": 1, "batch": 1,
            "beaconRandomness": "07".repeat(32)}),
        )
        .unwrap();
        assert_eq!(original.batches()[0].status, BatchStatus::Committed);
        assert_eq!(copy.batches()[0].status, BatchStatus::Revealed);
        assert_eq!((original.applied(), copy.applied()), (1, 2));
        assert_eq!(copy.entry_position("E-3"), Some(3));
        assert_eq!(copy.entry_position("nope"), None);
    }

    #[test]
    fn a_failed_event_does_not_count_as_applied() {
        let mut state = Replay::new("r", &[entry("a")]).unwrap();
        let error = state
            .apply_json(&serde_json::json!({"type": "void", "round": 1, "batch": 1, "reason": "x"}))
            .unwrap_err();
        assert_eq!(
            (error.code, error.event_index, state.applied()),
            (ErrorCode::OutOfSequence, Some(0), 0)
        );
    }
}
