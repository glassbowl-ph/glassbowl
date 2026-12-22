//! `ReplayState`: a raffle replayed so far, immutable, so Python copies share it freely and two
//! threads can read one without a borrow error. Extending it gives a new state.
//!
//! Pools, sequences and winners cross back as positions in the frozen list: Python maps them onto
//! its own list of IDs, so 20,000-entry pools share their strings instead of copying them.

use std::collections::BTreeMap;
use std::sync::Arc;

use glassbowl_core::raffle::{Batch, Entry, EntryPrivate, Replay, ReplayError};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use pyo3::types::{PyBytes, PyDict, PyList, PyString};
use serde_json::Value;

use crate::convert;

/// A failed event, as `(code, message, event index)`. Python raises its own `ReplayError`.
type Failure = (String, String, usize);

/// One batch without its pool (`pool()` gives that): `(round, batch, prior_winners, commitment,
/// commitment_hash, status, sequence, winners, replacements, void_reason)`, with entries as
/// positions and each replacement as `(entry, replaced_by, reason)`.
type BatchTuple<'py> = (
    i64,
    i64,
    &'static str,
    Bound<'py, PyDict>,
    Bound<'py, PyBytes>,
    &'static str,
    Vec<usize>,
    Vec<usize>,
    Vec<(usize, usize, String)>,
    Option<String>,
);

#[pyclass(frozen, module = "glassbowl_draw._engine")]
pub struct ReplayState {
    replay: Replay,
}

#[pymethods]
impl ReplayState {
    /// `privates[i]` is entry `i`'s private columns (a `dict[str, str]`) or their stored hash.
    #[new]
    fn new(
        py: Python<'_>,
        raffle_id: &str,
        ids: Vec<String>,
        privates: &Bound<'_, PyList>,
    ) -> PyResult<Self> {
        if ids.len() != privates.len() {
            return Err(PyValueError::new_err("one private value per entry ID"));
        }
        let entries = ids
            .into_iter()
            .zip(privates.iter())
            .map(|(id, private)| {
                let private = match private.cast::<PyString>() {
                    Ok(hash) => EntryPrivate::Hash(hash.to_str()?.to_owned()),
                    Err(_) => EntryPrivate::Columns(private.extract::<BTreeMap<String, String>>()?),
                };
                Ok(Entry { id, private })
            })
            .collect::<PyResult<Vec<_>>>()?;
        let replay = py
            .detach(|| Replay::new(raffle_id, &entries))
            .map_err(|e| PyValueError::new_err(e.to_string()))?;
        Ok(Self { replay })
    }

    /// How many events have been applied.
    #[getter]
    fn applied(&self) -> usize {
        self.replay.applied()
    }

    /// This state with `events` (in their JSON form) applied in turn, and the failure that stopped
    /// it, if any. A failed event leaves the new state part-way through it, as the core does.
    fn extended(
        &self,
        py: Python<'_>,
        events: &Bound<'_, PyList>,
    ) -> (ReplayState, Option<Failure>) {
        let events: Vec<Result<Value, String>> =
            events.iter().map(|event| convert::json(&event)).collect();
        let mut replay = self.replay.clone();
        let failure = py.detach(|| apply(&mut replay, &events));
        (ReplayState { replay }, failure)
    }

    fn batch_count(&self) -> usize {
        self.replay.batches().len()
    }

    fn batch<'py>(&self, py: Python<'py>, index: usize) -> PyResult<BatchTuple<'py>> {
        let batch = self.get(index)?;
        let position = |id: &str| self.position(id);
        let positions = |ids: &[Arc<str>]| ids.iter().map(|id| position(id)).collect();
        Ok((
            batch.round,
            batch.batch,
            batch.prior_winners.as_str(),
            commitment(py, batch)?,
            PyBytes::new(py, &batch.commitment_hash),
            batch.status.as_str(),
            positions(&batch.sequence),
            positions(&batch.winners),
            batch
                .replacements
                .iter()
                .map(|r| {
                    (
                        position(&r.entry_id),
                        position(&r.replaced_by),
                        r.reason.clone(),
                    )
                })
                .collect(),
            batch.void_reason.clone(),
        ))
    }

    /// A batch's pool as positions. It never changes once committed, so callers can keep it by
    /// the batch's commitment hash.
    fn pool(&self, index: usize) -> PyResult<Vec<usize>> {
        Ok(self
            .get(index)?
            .pool
            .iter()
            .map(|id| self.position(id))
            .collect())
    }
}

impl ReplayState {
    fn get(&self, index: usize) -> PyResult<&Batch> {
        self.replay
            .batches()
            .get(index)
            .ok_or_else(|| PyValueError::new_err(format!("no batch {index}")))
    }

    fn position(&self, id: &str) -> usize {
        self.replay
            .entry_position(id)
            .expect("every batch's entries come from the list")
    }
}

fn apply(replay: &mut Replay, events: &[Result<Value, String>]) -> Option<Failure> {
    for event in events {
        let applied = match event {
            Ok(event) => replay.apply_json(event),
            Err(message) => Err(ReplayError {
                code: glassbowl_core::raffle::ErrorCode::InvalidEvent,
                message: message.clone(),
                event_index: Some(replay.applied()),
            }),
        };
        if let Err(error) = applied {
            let index = error.event_index.unwrap_or(replay.applied());
            return Some((error.code.as_str().to_owned(), error.message, index));
        }
    }
    None
}

/// The commitment as a dict, its keys in the order the reference writes them.
fn commitment<'py>(py: Python<'py>, batch: &Batch) -> PyResult<Bound<'py, PyDict>> {
    let c = &batch.commitment;
    let dict = PyDict::new(py);
    dict.set_item("raffleId", &c.raffle_id)?;
    dict.set_item("round", c.round)?;
    dict.set_item("batch", c.batch)?;
    dict.set_item("poolRoot", hex(&c.pool_root))?;
    dict.set_item("poolSize", c.pool_size)?;
    dict.set_item("batchSize", c.batch_size)?;
    dict.set_item("alternates", c.alternates)?;
    dict.set_item("priorWinners", c.prior_winners.as_str())?;
    dict.set_item("beaconRound", c.beacon_round)?;
    dict.set_item("prevCommitmentHash", hex(&c.prev_commitment_hash))?;
    Ok(dict)
}

fn hex(bytes: &[u8]) -> String {
    glassbowl_core::hex::encode(bytes)
}
