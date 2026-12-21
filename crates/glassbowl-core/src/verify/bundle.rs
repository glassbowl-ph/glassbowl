//! Reading a bundle and holding it to the shape every verifier checks first (`shape.py`), so an
//! odd field gets the same verdict everywhere: integers are never booleans or fractions, and
//! times are UTC and real dates.

use serde_json::{Map, Value};

use super::problem::Problem;
use super::time::parse_utc_ms;
use crate::ALGORITHM;
use crate::canonical::{JsonNumber, MAX_SAFE_INTEGER, classify_number};

pub const BUNDLE_FORMAT: &str = "glassbowl-bundle/v1";

/// A bundle that has passed the shape check: every field the checks read, typed. Payloads, draw
/// events and published commitments stay JSON, as the checks compare them as JSON.
pub struct Bundle<'a> {
    pub event: &'a str,
    pub raffle_id: &'a str,
    pub upto: i64,
    pub audit: Vec<Record<'a>>,
    pub draws: &'a [Value],
    pub batches: Vec<Published<'a>>,
    pub entries: Option<Entries<'a>>,
}

pub struct Record<'a> {
    pub seq: i64,
    pub record_type: &'a str,
    pub at: &'a str,
    /// `at` in milliseconds since the epoch.
    pub at_ms: i64,
    pub payload: &'a Map<String, Value>,
    pub prev_hash: &'a str,
    pub hash: &'a str,
}

impl Record<'_> {
    pub fn is_draw(&self) -> bool {
        self.record_type.starts_with("draw.")
    }
}

/// A batch as the bundle publishes it.
pub struct Published<'a> {
    pub status: &'a str,
    pub commitment: &'a Value,
    pub commitment_hash: &'a str,
    pub beacon: Option<BeaconCopy<'a>>,
    pub winners: &'a Value,
    pub replacements: &'a Value,
    pub void_reason: Option<&'a str>,
}

/// The bundle's copy of drand's beacon for a batch.
pub struct BeaconCopy<'a> {
    pub round: i64,
    pub randomness: &'a str,
    pub signature: &'a str,
}

pub struct Entries<'a> {
    pub count: i64,
    pub pool_root: &'a str,
    pub list: Vec<EntryRow<'a>>,
}

pub struct EntryRow<'a> {
    pub id: &'a str,
    pub private_hash: &'a str,
    pub leaf_hash: &'a str,
}

/// JSON from bytes: UTF-8, possibly with a byte-order mark, as the command-line verifier reads a
/// file. Text JSON can't carry (lone surrogates, `NaN`) isn't a bundle.
pub fn parse(bytes: &[u8]) -> Result<Value, Problem> {
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    serde_json::from_slice(bytes).map_err(|_| Problem::NotABundle { reason: "not JSON" })
}

/// The bundle's format, then its shape (`verify.py` `_check_shape`).
pub fn check_shape(value: &Value) -> Result<Bundle<'_>, Problem> {
    let Value::Object(bundle) = value else {
        return Err(Problem::NotABundle {
            reason: "not an object",
        });
    };
    if bundle.get("format").and_then(Value::as_str) != Some(BUNDLE_FORMAT)
        || bundle.get("algorithm").and_then(Value::as_str) != Some(ALGORITHM)
    {
        let format = bundle.get("format").cloned().unwrap_or(Value::Null);
        return Err(Problem::UnknownFormat { format });
    }
    well_formed(bundle).ok_or(Problem::Malformed)
}

fn well_formed(b: &Map<String, Value>) -> Option<Bundle<'_>> {
    Some(Bundle {
        event: text(b.get("event"))?,
        raffle_id: text(b.get("raffleId"))?,
        upto: int(b.get("upto"))?,
        audit: list(b.get("audit"))?
            .iter()
            .map(record)
            .collect::<Option<_>>()?,
        draws: list(b.get("draws"))?,
        batches: list(b.get("batches"))?
            .iter()
            .map(published)
            .collect::<Option<_>>()?,
        entries: match b.get("entries")? {
            Value::Null => None,
            other => Some(entries(other)?),
        },
    })
}

/// A JSON integer within ±(2^53 − 1), written as one (`1`, `-0`; not `1.0`, `1e2` or `true`).
pub fn int(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::Number(n) => match classify_number(n) {
            JsonNumber::Int(i) if (-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(&i) => Some(i),
            _ => None,
        },
        _ => None,
    }
}

fn text(value: Option<&Value>) -> Option<&str> {
    value?.as_str()
}

fn list(value: Option<&Value>) -> Option<&[Value]> {
    value?.as_array().map(Vec::as_slice)
}

fn object(value: Option<&Value>) -> Option<&Map<String, Value>> {
    value?.as_object()
}

fn record(value: &Value) -> Option<Record<'_>> {
    let r = value.as_object()?;
    let at = text(r.get("at"))?;
    Some(Record {
        seq: int(r.get("seq"))?,
        record_type: text(r.get("type"))?,
        at,
        at_ms: parse_utc_ms(at)?,
        payload: object(r.get("payload"))?,
        prev_hash: text(r.get("prevHash"))?,
        hash: text(r.get("hash"))?,
    })
}

fn published(value: &Value) -> Option<Published<'_>> {
    let b = value.as_object()?;
    let winners = b.get("winners")?;
    let replacements = b.get("replacements")?;
    let all_text = winners.as_array()?.iter().all(Value::is_string);
    let all_objects = replacements.as_array()?.iter().all(Value::is_object);
    if !all_text || !all_objects {
        return None;
    }
    // Checked for their shape; the checks use the replayed round and batch numbers.
    int(b.get("round"))?;
    int(b.get("batch"))?;
    object(b.get("commitment"))?;
    Some(Published {
        status: text(b.get("status"))?,
        commitment: b.get("commitment")?,
        commitment_hash: text(b.get("commitmentHash"))?,
        beacon: match b.get("beacon")? {
            Value::Null => None,
            copy => Some(beacon_copy(copy)?),
        },
        winners,
        replacements,
        void_reason: match b.get("voidReason")? {
            Value::Null => None,
            reason => Some(reason.as_str()?),
        },
    })
}

fn beacon_copy(value: &Value) -> Option<BeaconCopy<'_>> {
    let c = value.as_object()?;
    Some(BeaconCopy {
        round: int(c.get("round"))?,
        randomness: text(c.get("randomness"))?,
        signature: text(c.get("signature"))?,
    })
}

fn entries(value: &Value) -> Option<Entries<'_>> {
    let e = value.as_object()?;
    Some(Entries {
        count: int(e.get("count"))?,
        pool_root: text(e.get("poolRoot"))?,
        list: list(e.get("list"))?
            .iter()
            .map(|x| {
                let x = x.as_object()?;
                Some(EntryRow {
                    id: text(x.get("id"))?,
                    private_hash: text(x.get("privateHash"))?,
                    leaf_hash: text(x.get("leafHash"))?,
                })
            })
            .collect::<Option<_>>()?,
    })
}
