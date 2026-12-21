//! The verdict as the Python CLI prints it: plain text (`cli.py` `_text`), or `--json`
//! (`json.dumps(asdict(verdict), indent=2)`).

use glassbowl_core::verify::{Sources, Verdict};

use crate::safe::safe;
use crate::words::{Difference, batch_name_of, difference, problem_words};

fn sources_words(sources: Sources) -> &'static str {
    match sources {
        Sources::Drand => {
            "every random number fetched from drand and checked against its public key"
        }
        Sources::Bundle => {
            "the record's copies, signed by drand, checked (drand wasn't asked or didn't answer)"
        }
        Sources::Mixed => {
            "random numbers from drand where it answered, the record's signed copies elsewhere"
        }
        Sources::None => "no random numbers used yet",
    }
}

fn checked_names(verdict: &Verdict) -> Vec<String> {
    verdict
        .checked
        .iter()
        .map(|c| batch_name_of(c.round, c.batch))
        .collect()
}

fn head(verdict: &Verdict) -> String {
    let fingerprint = verdict
        .head
        .as_deref()
        .filter(|h| !h.is_empty())
        .unwrap_or("none");
    format!(
        "Up to audit record {}, fingerprint {fingerprint}.",
        verdict.upto
    )
}

fn count(n: usize, singular: &str, plural: &str) -> String {
    format!("{n} {}", if n == 1 { singular } else { plural })
}

/// The verdict in words, without the final newline.
pub fn text(verdict: &Verdict) -> String {
    let Some(problem) = &verdict.problem else {
        let s = &verdict.summary;
        let counts = [
            count(s.batches, "batch", "batches"),
            count(s.winners, "winner", "winners"),
            count(s.redraws, "redraw", "redraws"),
            count(s.voids, "void", "voids"),
        ]
        .join(", ");
        return [
            format!("✓ Checked: {counts}."),
            format!("  Random numbers: {}.", sources_words(verdict.beacons)),
            format!("  {}", safe(&head(verdict))),
            "  Compare that fingerprint with one shown at the event: a record cut short or \
             rewritten afterwards would still check out on its own."
                .into(),
        ]
        .join("\n");
    };
    let mut lines = vec![format!(
        "✗ Doesn't match: {}",
        safe(&problem_words(problem))
    )];
    if let Some(d) = difference(problem) {
        lines.push(format!(
            "  {}: published {}, re-run here {}.",
            safe(&d.label),
            safe(&d.published),
            safe(&d.rerun)
        ));
        lines.push(format!("  {}", safe(&d.note)));
    }
    if !verdict.checked.is_empty() {
        lines.push(format!(
            "  Checked before that: {}.",
            checked_names(verdict).join(", ")
        ));
    }
    lines.push(format!("  {}", safe(&head(verdict))));
    lines.join("\n")
}

/// The verdict as Python's `json.dumps(asdict(verdict), indent=2)` writes it, without the final
/// newline: fields in the dataclass's order, and every character outside printable ASCII escaped
/// (`ensure_ascii`). The core always finishes, so `inconclusive` is always false.
pub fn json(verdict: &Verdict) -> String {
    let problem = verdict.problem.as_ref();
    let s = &verdict.summary;
    let opt_str = |v: Option<String>| v.map_or_else(|| "null".into(), |v| json_str(&v));
    let difference = problem.and_then(difference).map_or_else(
        || "null".into(),
        |Difference {
             label,
             published,
             rerun,
             note,
         }| {
            object(
                1,
                &[
                    ("label", json_str(&label)),
                    ("published", json_str(&published)),
                    ("rerun", json_str(&rerun)),
                    ("note", json_str(&note)),
                ],
            )
        },
    );
    let summary = object(
        1,
        &[
            ("batches", s.batches.to_string()),
            ("winners", s.winners.to_string()),
            ("redraws", s.redraws.to_string()),
            ("voids", s.voids.to_string()),
            ("beacons", s.beacons.to_string()),
        ],
    );
    let names = checked_names(verdict);
    let checked = if names.is_empty() {
        "[]".to_owned()
    } else {
        let items: Vec<String> = names
            .iter()
            .map(|n| format!("    {}", json_str(n)))
            .collect();
        format!("[\n{}\n  ]", items.join(",\n"))
    };
    object(
        0,
        &[
            ("ok", verdict.ok().to_string()),
            ("inconclusive", "false".into()),
            ("problem", opt_str(problem.map(problem_words))),
            (
                "at",
                verdict
                    .at()
                    .map_or_else(|| "null".into(), |at| at.to_string()),
            ),
            ("difference", difference),
            ("summary", summary),
            ("upto", verdict.upto.to_string()),
            ("head", opt_str(verdict.head.clone())),
            ("beacons", json_str(verdict.beacons.as_str())),
            ("checked", checked),
        ],
    )
}

/// `{…}` at nesting `depth`, two spaces a level, with values already written.
fn object(depth: usize, fields: &[(&str, String)]) -> String {
    let inner = "  ".repeat(depth + 1);
    let lines: Vec<String> = fields
        .iter()
        .map(|(key, value)| format!("{inner}{}: {value}", json_str(key)))
        .collect();
    format!("{{\n{}\n{}}}", lines.join(",\n"), "  ".repeat(depth))
}

/// A JSON string as Python writes it with `ensure_ascii`.
fn json_str(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            ' '..='~' => out.push(c),
            c => {
                let mut units = [0u16; 2];
                for unit in c.encode_utf16(&mut units) {
                    out.push_str(&format!("\\u{unit:04x}"));
                }
            }
        }
    }
    out.push('"');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strings_are_escaped_as_python_ensure_ascii_does() {
        assert_eq!(json_str("Round 1 · Batch 1"), r#""Round 1 \u00b7 Batch 1""#);
        assert_eq!(json_str("a…b"), r#""a\u2026b""#);
        assert_eq!(json_str("\u{7f}\u{1}\"\\\n"), r#""\u007f\u0001\"\\\n""#);
        assert_eq!(json_str("\u{1f600}"), r#""\ud83d\ude00""#);
    }
}
