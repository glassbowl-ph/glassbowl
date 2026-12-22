//! Checking an event's draws from its audit bundle (`glassbowl-bundle/v1`) and drand alone: first
//! a port of the retired Python `glassbowl_verify`'s `verify.py` and `shape.py`, now what the
//! audit page and `glassbowl-verify` both run.
//!
//! 1. the bundle is the expected event's, when one is named;
//! 2. the audit log's hash chain is intact;
//! 3. the entry list is the one locked in before the first draw (each leaf, and the root);
//! 4. the draw events are the ones in the audit log;
//! 5. replaying them gives every commitment, batch number, status and winner, and each batch
//!    was locked in before its random number existed;
//! 6. each random number is drand's own: from drand's relays, through the host, or the bundle's
//!    signed copy when no relay answered.
//!
//! It stops at the first thing that doesn't match and returns it as a [`Problem`]: a code and the
//! data to word it. Hosts fetch, report progress and choose the words, so what is judged is the
//! same everywhere. Checking runs in two steps around the one thing that needs the network:
//! [`prepare`] checks steps 1–5 and lists the drand rounds to fetch ([`Prepared::beacon_rounds`]);
//! the host fetches them into [`GenuineBeacons`]; [`Prepared::finish`] checks each batch.
//! Everything is synchronous, so it wraps the same way for WebAssembly and Python.
//!
//! What it can't show alone: a whole log rewritten after the event, or its end cut off and
//! rewritten, still links up and replays. Only a head seen earlier catches those, so the verdict
//! names the record it checked and its hash, to compare with one shown at the event.

mod batches;
mod beacons;
mod bundle;
mod chain;
mod draws;
mod entries;
mod json;
mod problem;
mod time;

use serde_json::{Value, json};

pub use batches::Source;
pub use beacons::GenuineBeacons;
pub use bundle::BUNDLE_FORMAT;
pub use problem::{BatchRef, Problem};

use crate::canonical::{JsonNumber, classify_number};
use crate::raffle::{Batch, BatchStatus};

/// Where the check has got to, for the screen. The host reports fetching beacons itself.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Progress {
    Audit,
    Entries,
    Batches { done: usize, total: usize },
}

/// What was checked, for "6 batches, 17 winners".
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Summary {
    pub batches: usize,
    pub winners: usize,
    pub redraws: usize,
    pub voids: usize,
    pub beacons: usize,
}

impl Summary {
    fn add(&mut self, batch: &Batch, revealed: bool) {
        self.batches += 1;
        match batch.status {
            BatchStatus::Revealed => self.winners += batch.winners.len(),
            BatchStatus::Voided => self.voids += 1,
            BatchStatus::Committed => {}
        }
        self.redraws += batch.replacements.len();
        self.beacons += usize::from(revealed);
    }
}

/// Where the random numbers were confirmed: drand's relays, the signatures in the bundle (no
/// relay answered), some of each, or none checked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Sources {
    Drand,
    Bundle,
    Mixed,
    None,
}

impl Sources {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Drand => "drand",
            Self::Bundle => "bundle",
            Self::Mixed => "mixed",
            Self::None => "none",
        }
    }

    fn add(self, source: Source) -> Self {
        match (self, source) {
            (Self::None | Self::Drand, Source::Drand) => Self::Drand,
            (Self::None | Self::Bundle, Source::Bundle) => Self::Bundle,
            _ => Self::Mixed,
        }
    }
}

/// A commitment that was checked: "Round 2 · Batch 1" in a host's words.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Checked {
    pub round: i64,
    pub batch: i64,
}

/// The outcome. Never "inconclusive": the crate always finishes. A host that couldn't (it
/// couldn't read the file, say) says so itself.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Verdict {
    /// The first thing that didn't match; `None` when everything did.
    pub problem: Option<Problem>,
    pub summary: Summary,
    /// The audit record the bundle goes up to, and its hash: the head to compare with one shown
    /// earlier. Read before the bundle is checked, as far as they can be.
    pub upto: i64,
    pub head: Option<String>,
    pub beacons: Sources,
    /// Each commitment checked, in order.
    pub checked: Vec<Checked>,
}

impl Verdict {
    pub fn ok(&self) -> bool {
        self.problem.is_none()
    }

    /// The batch the first difference is in (an index into the bundle's batches), if any.
    pub fn at(&self) -> Option<usize> {
        self.problem.as_ref().and_then(Problem::at)
    }

    pub fn to_json(&self) -> Value {
        let s = &self.summary;
        json!({
            "ok": self.ok(),
            "problem": self.problem.as_ref().map(Problem::to_json),
            "at": self.at(),
            "summary": {
                "batches": s.batches, "winners": s.winners, "redraws": s.redraws,
                "voids": s.voids, "beacons": s.beacons,
            },
            "upto": self.upto,
            "head": self.head,
            "beacons": self.beacons.as_str(),
            "checked": self.checked.iter().map(|c| json!({ "round": c.round, "batch": c.batch })).collect::<Vec<_>>(),
        })
    }
}

/// A bundle checked up to its batches, waiting for drand's beacons.
pub struct Prepared {
    value: Value,
    replayed: Vec<Batch>,
    upto: i64,
    head: Option<String>,
}

/// Check `bytes` (the bundle's JSON, UTF-8) up to its batches, as the record of `event_id` when
/// given. On a problem, the verdict is final.
pub fn prepare(
    bytes: &[u8],
    event_id: Option<&str>,
    progress: &mut dyn FnMut(Progress),
) -> Result<Prepared, Box<Verdict>> {
    let fail = |problem, upto, head| {
        Box::new(Verdict {
            problem: Some(problem),
            summary: Summary::default(),
            upto,
            head,
            beacons: Sources::None,
            checked: Vec::new(),
        })
    };
    let value = bundle::parse(bytes).map_err(|p| fail(p, 0, None))?;
    let (upto, head) = position(&value);
    let replayed =
        check_up_to_batches(&value, event_id, progress).map_err(|p| fail(p, upto, head.clone()))?;
    Ok(Prepared {
        value,
        replayed,
        upto,
        head,
    })
}

fn check_up_to_batches(
    value: &Value,
    event_id: Option<&str>,
    progress: &mut dyn FnMut(Progress),
) -> Result<Vec<Batch>, Problem> {
    let bundle = bundle::check_shape(value)?;
    if let Some(named) = event_id
        && (bundle.event != named || bundle.raffle_id != named)
    {
        return Err(Problem::WrongEvent {
            named: named.to_owned(),
            event: bundle.event.to_owned(),
            raffle_id: bundle.raffle_id.to_owned(),
        });
    }
    if bundle.raffle_id != bundle.event {
        return Err(Problem::EventMismatch {
            event: bundle.event.to_owned(),
            raffle_id: bundle.raffle_id.to_owned(),
        });
    }
    progress(Progress::Audit);
    chain::check_chain(&bundle)?;
    progress(Progress::Entries);
    let entries = entries::check_entries(&bundle)?;
    draws::check_draws(&bundle)?;
    let replayed = draws::replay(&bundle, &entries)?;
    if replayed.len() != bundle.batches.len() {
        return Err(Problem::BatchCount {
            published: bundle.batches.len(),
            replayed: replayed.len(),
        });
    }
    Ok(replayed)
}

impl Prepared {
    /// The drand rounds the revealed batches used, each once, in order: the host fetches these
    /// (each from the first relay that serves a genuine copy) into [`GenuineBeacons`].
    pub fn beacon_rounds(&self) -> Vec<u64> {
        let mut rounds = Vec::new();
        for batch in self.replayed.iter().filter(|b| !b.sequence.is_empty()) {
            if let Ok(round) = u64::try_from(batch.commitment.beacon_round)
                && !rounds.contains(&round)
            {
                rounds.push(round);
            }
        }
        rounds
    }

    /// Check each batch against the beacons the host fetched (none, offline: the bundle's own
    /// signed copies are checked instead).
    pub fn finish(self, beacons: &GenuineBeacons, progress: &mut dyn FnMut(Progress)) -> Verdict {
        let mut verdict = Verdict {
            problem: None,
            summary: Summary::default(),
            upto: self.upto,
            head: self.head.clone(),
            beacons: Sources::None,
            checked: Vec::new(),
        };
        // prepare has passed this bundle's shape; it's read again to borrow from it here.
        let bundle = match bundle::check_shape(&self.value) {
            Ok(bundle) => bundle,
            Err(problem) => {
                verdict.problem = Some(problem);
                return verdict;
            }
        };
        let total = self.replayed.len();
        for (i, batch) in self.replayed.iter().enumerate() {
            progress(Progress::Batches { done: i, total });
            let check = batches::check_batch(&bundle, i, batch, beacons);
            if let Some(source) = check.source {
                verdict.beacons = verdict.beacons.add(source);
            }
            if check.problem.is_some() {
                verdict.problem = check.problem;
                return verdict;
            }
            verdict.checked.push(Checked {
                round: batch.round,
                batch: batch.batch,
            });
            verdict.summary.add(batch, check.revealed);
        }
        progress(Progress::Batches { done: total, total });
        verdict
    }
}

/// Both steps with beacons already at hand (none, to check offline), without progress.
pub fn verify_bundle(bytes: &[u8], event_id: Option<&str>, beacons: &GenuineBeacons) -> Verdict {
    match prepare(bytes, event_id, &mut |_| {}) {
        Ok(prepared) => prepared.finish(beacons, &mut |_| {}),
        Err(verdict) => *verdict,
    }
}

/// The audit record the bundle claims to go up to, and its last record's hash, as far as they can
/// be read before the bundle is checked (`verify.py` `_position`). An `upto` beyond an i64 reads
/// as 0 here, where the retired Python verifier kept it; such a bundle is malformed either way.
fn position(value: &Value) -> (i64, Option<String>) {
    let upto = match value.get("upto") {
        Some(Value::Number(n)) if !matches!(classify_number(n), JsonNumber::NotInteger) => {
            n.as_i64().unwrap_or(0)
        }
        _ => 0,
    };
    let head = value
        .get("audit")
        .and_then(Value::as_array)
        .and_then(|audit| audit.last())
        .and_then(|last| last.get("hash"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    (upto, head)
}
