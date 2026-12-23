//! Each verdict code in the Python CLI's words (`verify.py`), letter for letter: the CLI's output
//! is its contract, frozen in `tests/python-cli.json`.

use glassbowl_core::verify::{BatchRef, Problem};
use serde_json::Value;
use unicode_general_category::{GeneralCategory, get_general_category};

use crate::safe::is_other;

/// The first difference, side by side: "3rd winner of the batch · published E-1277 · re-run here
/// E-1301".
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Difference {
    pub label: String,
    pub published: String,
    pub rerun: String,
    pub note: String,
}

/// What didn't match, in plain words.
pub fn problem_words(problem: &Problem) -> String {
    match problem {
        Problem::NotABundle { .. } => "This isn't a record this tool can read.".into(),
        Problem::UnknownFormat { format } => format!(
            "This record is in a format this tool can't check ({}).",
            python_str(format)
        ),
        Problem::Malformed => "This record is incomplete or malformed: it can't be checked.".into(),
        Problem::WrongEvent { .. } => {
            "This record is for a different event from the one you named.".into()
        }
        Problem::EventMismatch { .. } => {
            "This record's draws are for a different event from its audit log.".into()
        }
        Problem::AuditRecordMissing { position, seq } => {
            format!("Audit record {position} is missing: the log jumps to record {seq}.")
        }
        Problem::AuditLinkBroken { position } => {
            format!("Audit record {position} doesn't link to the record before it.")
        }
        Problem::AuditValueInvalid {
            position,
            record_type,
        } => {
            format!("Audit record {position} ({record_type}) holds values a record can't have.")
        }
        Problem::AuditRecordAltered {
            position,
            record_type,
            ..
        } => format!(
            "Audit record {position} ({record_type}) has been changed: its fingerprint doesn't \
             match what it says."
        ),
        Problem::AuditUptoMismatch { upto, .. } => {
            format!("The record says it goes up to audit record {upto}, but it doesn't.")
        }
        Problem::EntriesFrozenTwice => {
            "The audit log locks in the entry list more than once.".into()
        }
        Problem::EntriesMissing => {
            "There were draws, but the record has no locked-in entry list.".into()
        }
        Problem::EntriesFrozenAfterDraw => {
            "The entry list was locked in after the first draw.".into()
        }
        Problem::EntriesNotAsFrozen => {
            "The entry list isn't the one the audit log says was locked in.".into()
        }
        Problem::EntryInvalid { entry_id } => format!("Entry {entry_id} isn't a valid entry."),
        Problem::EntryAltered { entry_id, .. } => {
            format!("Entry {entry_id} doesn't match its fingerprint.")
        }
        Problem::PoolRootMismatch { .. } => {
            "The entry list doesn't match the fingerprint locked in \
             before the draws: an entry was changed, added or removed."
                .into()
        }
        Problem::DrawLogLength { .. } => {
            "The draw log and the audit log don't list the same draws.".into()
        }
        Problem::DrawLogAltered { draw, seq } => {
            format!("Draw {draw} in the draw log isn't the one in audit record {seq}.")
        }
        Problem::DrawRulesBroken { seq, rule } => format!(
            "Audit record {seq} breaks the draw rules ({}): it couldn't have happened.",
            rule.as_str()
        ),
        Problem::ReplayFailed { message } => format!("The draws couldn't be re-run: {message}"),
        Problem::BatchCount {
            published,
            replayed,
        } => format!("The record lists {published} batches, but its draw log makes {replayed}."),
        Problem::CommitmentMismatch { batch } => format!(
            "{}: what was locked in isn't what re-running the draws gives.",
            batch_name(batch)
        ),
        Problem::CommitNotLogged { batch } => {
            format!(
                "{}: the audit log locked in something else.",
                batch_name(batch)
            )
        }
        Problem::CommittedLate { batch } => format!(
            "{} was locked in after drand's round {} was already out, so its random number was \
             known.",
            batch_name(batch),
            batch.beacon_round
        ),
        Problem::BatchNumberMismatch {
            batch,
            published_round,
            published_batch,
        } => format!(
            "{}: the record lists it as {}.",
            batch_name(batch),
            batch_name_of(*published_round, *published_batch)
        ),
        Problem::StatusMismatch {
            batch,
            published,
            replayed,
        } => format!(
            "{}: the record says {}, but re-running the draws says {}.",
            batch_name(batch),
            status_words(published),
            status_words(replayed)
        ),
        Problem::WinnersMismatch {
            batch,
            published,
            replayed,
            ..
        } => format!(
            "{}: the published winners are {}; re-running the draw gives {}.",
            batch_name(batch),
            id_list(published),
            id_list(replayed)
        ),
        Problem::RedrawsMismatch { batch } => {
            format!(
                "{}: its redraws or void aren't the ones in the audit log.",
                batch_name(batch)
            )
        }
        Problem::RevealedEarly { batch } => format!(
            "{} was revealed before drand's round {} came out.",
            batch_name(batch),
            batch.beacon_round
        ),
        Problem::BeaconCopyWrongRound { batch, .. } => format!(
            "{}: the record's copy of drand's beacon is for another round.",
            batch_name(batch)
        ),
        Problem::BeaconSignatureNotDrands { batch } => format!(
            "{}: the record's copy of drand's signature for round {} isn't drand's.",
            batch_name(batch),
            batch.beacon_round
        ),
        Problem::BeaconUnconfirmed { batch } => format!(
            "{}: drand's round {} couldn't be confirmed, and the record's copy isn't signed by \
             drand.",
            batch_name(batch),
            batch.beacon_round
        ),
        Problem::RandomnessMismatch { batch, .. } => format!(
            "{}: the random number used isn't drand's round {}.",
            batch_name(batch),
            batch.beacon_round
        ),
    }
}

/// The first difference side by side, for the two findings that have one.
pub fn difference(problem: &Problem) -> Option<Difference> {
    match problem {
        Problem::WinnersMismatch {
            batch,
            position,
            published,
            replayed,
        } => {
            let k = position - 1;
            let or_none = |ids: &[String]| ids.get(k).cloned().unwrap_or_else(|| "none".into());
            Some(Difference {
                label: format!("{} winner of the batch", ordinal(*position)),
                published: or_none(published),
                rerun: or_none(replayed),
                note: format!(
                    "Same entry list and random number (quicknet #{}), different result, so the \
                     published winners don't follow from the draw.",
                    thousands(batch.beacon_round)
                ),
            })
        }
        Problem::RandomnessMismatch { batch, used, drand } => Some(Difference {
            label: "Random number".into(),
            published: short_hex(used),
            rerun: short_hex(drand),
            note: format!(
                "drand's round {} is a different number, so this batch wasn't drawn with the \
                 random number it was locked in to.",
                thousands(batch.beacon_round)
            ),
        }),
        _ => None,
    }
}

/// "Round 2 · Batch 1".
pub fn batch_name(batch: &BatchRef) -> String {
    batch_name_of(batch.round, batch.batch)
}

pub fn batch_name_of(round: i64, batch: i64) -> String {
    format!("Round {round} · Batch {batch}")
}

fn id_list(ids: &[String]) -> String {
    if ids.is_empty() {
        "none".into()
    } else {
        ids.join(", ")
    }
}

fn status_words(status: &str) -> String {
    match status {
        "COMMITTED" => "locked in",
        "REVEALED" => "drawn",
        "VOIDED" => "voided",
        other => other,
    }
    .into()
}

/// "1st", "2nd", "11th", "21st".
pub fn ordinal(n: usize) -> String {
    let suffix = match (n % 100, n % 10) {
        (11..=13, _) => "th",
        (_, 1) => "st",
        (_, 2) => "nd",
        (_, 3) => "rd",
        _ => "th",
    };
    format!("{n}{suffix}")
}

/// An integer with thousands separators, as Python's `{n:,}`.
pub fn thousands(n: i64) -> String {
    let digits = n.unsigned_abs().to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    if n < 0 { format!("-{out}") } else { out }
}

/// "ea39ddf5…43b6", counted in characters.
pub fn short_hex(value: &str) -> String {
    let chars: Vec<char> = value.chars().collect();
    if chars.len() <= 12 {
        return value.to_owned();
    }
    let head: String = chars[..8].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}…{tail}")
}

/// A JSON value as Python's `str()` prints it once `json.loads` has read it: `None`, `True`,
/// text as it is, floats as `repr` writes them. Objects print their keys sorted, where Python
/// keeps the file's order (a documented difference).
pub fn python_str(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        other => python_repr(other),
    }
}

fn python_repr(value: &Value) -> String {
    match value {
        Value::Null => "None".into(),
        Value::Bool(true) => "True".into(),
        Value::Bool(false) => "False".into(),
        Value::Number(n) => python_number(&n.to_string()),
        Value::String(s) => python_str_repr(s),
        Value::Array(items) => {
            format!(
                "[{}]",
                items.iter().map(python_repr).collect::<Vec<_>>().join(", ")
            )
        }
        Value::Object(map) => format!(
            "{{{}}}",
            map.iter()
                .map(|(k, v)| format!("{}: {}", python_str_repr(k), python_repr(v)))
                .collect::<Vec<_>>()
                .join(", ")
        ),
    }
}

/// A JSON number's text as Python prints what `json.loads` made of it: an int as its digits
/// (`-0` is `0`), anything else as a float's `repr`.
fn python_number(text: &str) -> String {
    let digits = text.strip_prefix('-').unwrap_or(text);
    if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) {
        return if digits.bytes().all(|b| b == b'0') {
            "0".into()
        } else {
            text.into()
        };
    }
    text.parse::<f64>()
        .map_or_else(|_| text.into(), python_float_repr)
}

/// Python's `repr(float)`: the shortest digits that read back, fixed between 1e-4 and 1e16,
/// otherwise `d.ddde±XX`.
fn python_float_repr(f: f64) -> String {
    if f.is_infinite() {
        return if f > 0.0 { "inf".into() } else { "-inf".into() };
    }
    if f == 0.0 {
        return if f.is_sign_negative() {
            "-0.0".into()
        } else {
            "0.0".into()
        };
    }
    let scientific = format!("{:e}", f.abs());
    let (mantissa, exponent) = scientific.split_once('e').unwrap_or((&scientific, "0"));
    let digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
    let exponent: i32 = exponent.parse().unwrap_or(0);
    let sign = if f < 0.0 { "-" } else { "" };
    let body = if (-4..16).contains(&exponent) {
        if exponent >= 0 {
            let point = exponent as usize + 1;
            let whole = format!("{digits:0<point$}");
            let (whole, fraction) = whole.split_at(point);
            let fraction = if fraction.is_empty() { "0" } else { fraction };
            format!("{whole}.{fraction}")
        } else {
            format!("0.{}{digits}", "0".repeat((-exponent - 1) as usize))
        }
    } else {
        let (first, rest) = digits.split_at(1);
        let rest = if rest.is_empty() {
            String::new()
        } else {
            format!(".{rest}")
        };
        let exp_sign = if exponent < 0 { '-' } else { '+' };
        format!("{first}{rest}e{exp_sign}{:02}", exponent.abs())
    };
    format!("{sign}{body}")
}

/// Python's `repr(str)`: single quotes unless the text has one and no double quote, and
/// non-printable characters escaped.
fn python_str_repr(s: &str) -> String {
    let quote = if s.contains('\'') && !s.contains('"') {
        '"'
    } else {
        '\''
    };
    let mut out = String::from(quote);
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '\t' => out.push_str("\\t"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            c if c == quote => {
                out.push('\\');
                out.push(c);
            }
            c if !is_printable(c) => {
                let n = c as u32;
                if n < 0x100 {
                    out.push_str(&format!("\\x{n:02x}"));
                } else if n < 0x1_0000 {
                    out.push_str(&format!("\\u{n:04x}"));
                } else {
                    out.push_str(&format!("\\U{n:08x}"));
                }
            }
            c => out.push(c),
        }
    }
    out.push(quote);
    out
}

/// Python's `str.isprintable` for one character: not `C*`, and no separator but the space.
fn is_printable(c: char) -> bool {
    let separator = matches!(
        get_general_category(c),
        GeneralCategory::SpaceSeparator
            | GeneralCategory::LineSeparator
            | GeneralCategory::ParagraphSeparator
    );
    !is_other(c) && (c == ' ' || !separator)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ordinals() {
        let got: Vec<String> = [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111, 112]
            .map(ordinal)
            .into();
        assert_eq!(
            got,
            [
                "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd",
                "101st", "111th", "112th"
            ]
        );
    }

    #[test]
    fn thousands_separators() {
        assert_eq!(thousands(0), "0");
        assert_eq!(thousands(999), "999");
        assert_eq!(thousands(1000), "1,000");
        assert_eq!(thousands(34_874_724), "34,874,724");
        assert_eq!(thousands(-1_234_567), "-1,234,567");
    }

    #[test]
    fn short_hex_keeps_short_values() {
        assert_eq!(short_hex("abcdef012345"), "abcdef012345");
        assert_eq!(short_hex("abcdef0123456"), "abcdef01…3456");
    }

    #[test]
    fn values_print_as_python_prints_them() {
        let cases = [
            ("null", "None"),
            ("true", "True"),
            (r#""something-else/v9""#, "something-else/v9"),
            ("12", "12"),
            ("-0", "0"),
            ("1.5", "1.5"),
            ("1e20", "1e+20"),
            ("1e2", "100.0"),
            ("1e16", "1e+16"),
            ("1.5e15", "1500000000000000.0"),
            ("0.0001", "0.0001"),
            ("0.00001", "1e-05"),
            ("-2.5e-7", "-2.5e-07"),
            ("-0.0", "-0.0"),
            ("1e400", "inf"),
            (r#"[1, "a", null, 2.0]"#, "[1, 'a', None, 2.0]"),
            (
                r#"["it's", "say \"x\"", "both ' \""]"#,
                r#"["it's", 'say "x"', 'both \' "']"#,
            ),
            (
                r#"{"b": "\u0085 x", "a": [true]}"#,
                r"{'a': [True], 'b': '\x85\xa0x'}",
            ),
        ];
        for (json, python) in cases {
            let value: Value = serde_json::from_str(json).unwrap();
            assert_eq!(python_str(&value), python, "{json}");
        }
    }
}
