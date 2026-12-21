//! Events and their strict JSON form.

use serde_json::{Map, Value};

use super::ReplayError;
use crate::canonical::{JsonNumber, MAX_SAFE_INTEGER, classify_number};
use crate::hex;
use crate::seed::HASH_SIZE;

/// Whether a round's pool leaves out the final winners of earlier rounds.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum PriorWinners {
    Exclude,
    Include,
}

impl PriorWinners {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Exclude => "EXCLUDE",
            Self::Include => "INCLUDE",
        }
    }
}

// Integers are i64 so that an event built directly with an out-of-range value is refused by
// `validate_event`, as the reference refuses it, rather than being unrepresentable.

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Commit {
    pub round: i64,
    pub batch: i64,
    pub batch_size: i64,
    pub alternates: i64,
    pub prior_winners: PriorWinners,
    pub beacon_round: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Reveal {
    pub round: i64,
    pub batch: i64,
    pub beacon_randomness: [u8; HASH_SIZE],
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Redraw {
    pub round: i64,
    pub batch: i64,
    pub entry_id: String,
    pub reason: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Disqualify {
    pub round: i64,
    pub entry_id: String,
    pub reason: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Void {
    pub round: i64,
    pub batch: i64,
    pub reason: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    Commit(Commit),
    Reveal(Reveal),
    Redraw(Redraw),
    Disqualify(Disqualify),
    Void(Void),
}

/// Required and optional keys of each event type, besides `type` (`raffle.py` `_FIELDS`).
fn fields(kind: &str) -> Option<(&'static [&'static str], &'static [&'static str])> {
    Some(match kind {
        "commit" => (
            &["batch", "batchSize", "beaconRound", "round"],
            &["alternates", "priorWinners"],
        ),
        "reveal" => (&["batch", "beaconRandomness", "round"], &[]),
        "redraw" => (&["batch", "entryId", "reason", "round"], &[]),
        "disqualify" => (&["entryId", "reason", "round"], &[]),
        "void" => (&["batch", "reason", "round"], &[]),
        _ => return None,
    })
}

fn int(data: &Map<String, Value>, key: &str) -> Result<i64, ReplayError> {
    let value = &data[key];
    match value {
        Value::Number(n) => match classify_number(n) {
            JsonNumber::Int(i) => Ok(i),
            // Written as an integer but beyond i64: the reference reads it, then refuses its range.
            JsonNumber::IntOutOfRange => Err(ReplayError::invalid(format!(
                "{key} must be between its minimum and 2**53 - 1, got {n}"
            ))),
            JsonNumber::NotInteger => Err(ReplayError::invalid(format!(
                "{key} must be an integer, got {n}"
            ))),
        },
        _ => Err(ReplayError::invalid(format!(
            "{key} must be an integer, got {value}"
        ))),
    }
}

fn string(data: &Map<String, Value>, key: &str) -> Result<String, ReplayError> {
    match &data[key] {
        Value::String(s) => Ok(s.clone()),
        other => Err(ReplayError::invalid(format!(
            "{key} must be a string, got {other}"
        ))),
    }
}

fn hash(data: &Map<String, Value>, key: &str) -> Result<[u8; HASH_SIZE], ReplayError> {
    hex::decode_hash(&string(data, key)?).ok_or_else(|| {
        ReplayError::invalid(format!(
            "{key} must be {} lowercase hex characters",
            2 * HASH_SIZE
        ))
    })
}

/// Build an event from its JSON form, strictly.
///
/// Keys are camelCase with a `type` field. Unknown keys, missing keys, values of the wrong JSON
/// type (`true` or `1.5` for an integer, `"2"` for a number) and hashes that aren't 64 lowercase
/// hex characters are all `INVALID_EVENT`. A commit's `alternates` defaults to its `batchSize`
/// and its `priorWinners` to `EXCLUDE`. Anything that isn't a JSON object is `INVALID_EVENT` too.
pub fn parse_event(data: &Value) -> Result<Event, ReplayError> {
    let Value::Object(data) = data else {
        return Err(ReplayError::invalid("an event must be a JSON object"));
    };
    let kind = match data.get("type") {
        Some(Value::String(kind)) if fields(kind).is_some() => kind.as_str(),
        other => {
            return Err(ReplayError::invalid(format!(
                "unknown event type {other:?}"
            )));
        }
    };
    let (required, optional) = fields(kind).expect("checked above");
    let missing: Vec<&str> = required
        .iter()
        .copied()
        .filter(|k| !data.contains_key(*k))
        .collect();
    if !missing.is_empty() {
        return Err(ReplayError::invalid(format!(
            "{kind} is missing {missing:?}"
        )));
    }
    let mut unknown: Vec<&str> = data
        .keys()
        .map(String::as_str)
        .filter(|k| *k != "type" && !required.contains(k) && !optional.contains(k))
        .collect();
    if !unknown.is_empty() {
        unknown.sort_unstable();
        return Err(ReplayError::invalid(format!(
            "{kind} has unknown keys {unknown:?}"
        )));
    }

    let event = match kind {
        "commit" => {
            let batch_size = int(data, "batchSize")?;
            let prior_winners = match data.get("priorWinners") {
                None => PriorWinners::Exclude,
                Some(Value::String(s)) if s == "EXCLUDE" => PriorWinners::Exclude,
                Some(Value::String(s)) if s == "INCLUDE" => PriorWinners::Include,
                Some(other) => {
                    return Err(ReplayError::invalid(format!(
                        "priorWinners must be EXCLUDE or INCLUDE, got {other}"
                    )));
                }
            };
            Event::Commit(Commit {
                round: int(data, "round")?,
                batch: int(data, "batch")?,
                batch_size,
                alternates: if data.contains_key("alternates") {
                    int(data, "alternates")?
                } else {
                    batch_size
                },
                prior_winners,
                beacon_round: int(data, "beaconRound")?,
            })
        }
        "reveal" => {
            let beacon_randomness = hash(data, "beaconRandomness")?;
            Event::Reveal(Reveal {
                round: int(data, "round")?,
                batch: int(data, "batch")?,
                beacon_randomness,
            })
        }
        "redraw" => {
            let (entry_id, reason) = (string(data, "entryId")?, string(data, "reason")?);
            Event::Redraw(Redraw {
                round: int(data, "round")?,
                batch: int(data, "batch")?,
                entry_id,
                reason,
            })
        }
        "disqualify" => Event::Disqualify(Disqualify {
            round: int(data, "round")?,
            entry_id: string(data, "entryId")?,
            reason: string(data, "reason")?,
        }),
        _ => Event::Void(Void {
            round: int(data, "round")?,
            batch: int(data, "batch")?,
            reason: string(data, "reason")?,
        }),
    };
    validate_event(&event)?;
    Ok(event)
}

/// Check an event's own values, independent of history. Refuses with `INVALID_EVENT`.
///
/// Rounds, batches and beacon rounds are ≥ 1, `batchSize` ≥ 1, `alternates` ≥ 0, and every integer
/// is at most `2^53 - 1` (the canonical JSON limit). Beacon randomness is 32 bytes by type.
pub fn validate_event(event: &Event) -> Result<(), ReplayError> {
    let mut checks: Vec<(&str, i64, i64)> = Vec::with_capacity(5);
    match event {
        Event::Commit(c) => checks.extend([
            ("round", c.round, 1),
            ("batch", c.batch, 1),
            ("batch_size", c.batch_size, 1),
            ("alternates", c.alternates, 0),
            ("beacon_round", c.beacon_round, 1),
        ]),
        Event::Reveal(r) => checks.extend([("round", r.round, 1), ("batch", r.batch, 1)]),
        Event::Redraw(r) => checks.extend([("round", r.round, 1), ("batch", r.batch, 1)]),
        Event::Disqualify(d) => checks.push(("round", d.round, 1)),
        Event::Void(v) => checks.extend([("round", v.round, 1), ("batch", v.batch, 1)]),
    }
    for (name, value, minimum) in checks {
        if !(minimum..=MAX_SAFE_INTEGER).contains(&value) {
            return Err(ReplayError::invalid(format!(
                "{name} must be between {minimum} and 2**53 - 1, got {value}"
            )));
        }
    }
    Ok(())
}
