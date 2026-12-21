//! Canonical JSON for everything that is hashed: RFC 8785 (JCS) with a restricted value domain.
//!
//! Allowed values are strings, booleans, integers with `|x| < 2^53`, lists of allowed values and
//! objects with string keys. Floats and `null` are rejected, so every implementation produces the
//! same bytes without depending on number formatting. Port of `canonical.py`.
//!
//! Strings can't hold an unpaired surrogate here: a Rust `&str` is always valid UTF-8, and JSON
//! input with a lone `\ud800` escape is refused by the parser.

use std::collections::BTreeMap;
use std::fmt;

/// The largest integer allowed, `2^53 - 1`; the smallest is its negation.
pub const MAX_SAFE_INTEGER: i64 = (1 << 53) - 1;

/// A value in the canonical domain.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CanonicalValue {
    Str(String),
    Bool(bool),
    Int(i64),
    List(Vec<CanonicalValue>),
    Object(BTreeMap<String, CanonicalValue>),
}

/// A value outside the canonical domain.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CanonicalJsonError(pub String);

impl fmt::Display for CanonicalJsonError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for CanonicalJsonError {}

/// How a JSON number is written, as the reference reads it: an integer is written without a
/// fraction or exponent (`-0` is the integer 0; `1.0` and `1e2` are not integers).
pub(crate) enum JsonNumber {
    Int(i64),
    /// Written as an integer, but too large for an i64 (so outside the domain anyway).
    IntOutOfRange,
    NotInteger,
}

pub(crate) fn classify_number(number: &serde_json::Number) -> JsonNumber {
    // With serde_json's `arbitrary_precision`, a number keeps its digits as written (only an
    // exponent is normalised, `1E2` to `1e+2`), so integer text can be told from `-0.0` or `1e2`.
    let text = number.to_string();
    let digits = text.strip_prefix('-').unwrap_or(&text);
    let integer_text = !digits.is_empty()
        && digits.bytes().all(|b| b.is_ascii_digit())
        && (digits == "0" || !digits.starts_with('0'));
    if !integer_text {
        return JsonNumber::NotInteger;
    }
    match text.parse::<i64>() {
        Ok(value) => JsonNumber::Int(value),
        Err(_) => JsonNumber::IntOutOfRange,
    }
}

impl CanonicalValue {
    /// The value as parsed JSON, for writing it out (not for hashing: use [`canonical_json`]).
    pub fn to_json(&self) -> serde_json::Value {
        use serde_json::Value;
        match self {
            Self::Str(s) => Value::from(s.as_str()),
            Self::Bool(b) => Value::from(*b),
            Self::Int(i) => Value::from(*i),
            Self::List(items) => Value::Array(items.iter().map(Self::to_json).collect()),
            Self::Object(map) => {
                Value::Object(map.iter().map(|(k, v)| (k.clone(), v.to_json())).collect())
            }
        }
    }
}

impl TryFrom<&serde_json::Value> for CanonicalValue {
    type Error = CanonicalJsonError;

    /// The canonical value of parsed JSON: `null` and numbers not written as integers are refused.
    fn try_from(value: &serde_json::Value) -> Result<Self, Self::Error> {
        from_json(value, "$")
    }
}

fn from_json(value: &serde_json::Value, path: &str) -> Result<CanonicalValue, CanonicalJsonError> {
    use serde_json::Value;
    Ok(match value {
        Value::Null => return Err(CanonicalJsonError(format!("{path}: null is not allowed"))),
        Value::Bool(b) => CanonicalValue::Bool(*b),
        Value::String(s) => CanonicalValue::Str(s.clone()),
        Value::Number(n) => match classify_number(n) {
            JsonNumber::Int(i) => CanonicalValue::Int(i),
            JsonNumber::IntOutOfRange => {
                return Err(CanonicalJsonError(format!(
                    "{path}: integer {n} is outside ±(2**53 - 1)"
                )));
            }
            JsonNumber::NotInteger => {
                return Err(CanonicalJsonError(format!("{path}: {n} is not an integer")));
            }
        },
        Value::Array(items) => CanonicalValue::List(
            items
                .iter()
                .enumerate()
                .map(|(i, item)| from_json(item, &format!("{path}[{i}]")))
                .collect::<Result<_, _>>()?,
        ),
        Value::Object(map) => CanonicalValue::Object(
            map.iter()
                .map(|(k, v)| Ok((k.clone(), from_json(v, &format!("{path}.{k}"))?)))
                .collect::<Result<_, _>>()?,
        ),
    })
}

/// Encode `value` as RFC 8785 canonical JSON (UTF-8), after checking its domain.
pub fn canonical_json(value: &CanonicalValue) -> Result<Vec<u8>, CanonicalJsonError> {
    let mut out = Vec::new();
    write_value(&mut out, value).map_err(|OutOfRange { path, value }| {
        CanonicalJsonError(format!("${path}: integer {value} is outside ±(2**53 - 1)"))
    })?;
    Ok(out)
}

/// An integer outside the domain, and where: the path is built only on the way out of an error,
/// so encoding allocates nothing for it.
struct OutOfRange {
    path: String,
    value: i64,
}

fn write_value(out: &mut Vec<u8>, value: &CanonicalValue) -> Result<(), OutOfRange> {
    match value {
        CanonicalValue::Str(s) => write_string(out, s),
        CanonicalValue::Bool(b) => out.extend_from_slice(if *b { b"true" } else { b"false" }),
        CanonicalValue::Int(i) => {
            if !(-MAX_SAFE_INTEGER..=MAX_SAFE_INTEGER).contains(i) {
                return Err(OutOfRange {
                    path: String::new(),
                    value: *i,
                });
            }
            out.extend_from_slice(i.to_string().as_bytes());
        }
        CanonicalValue::List(items) => {
            out.push(b'[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                write_value(out, item).map_err(|e| OutOfRange {
                    path: format!("[{i}]{}", e.path),
                    ..e
                })?;
            }
            out.push(b']');
        }
        CanonicalValue::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort_by(|a, b| utf16_order(a, b));
            out.push(b'{');
            for (i, key) in keys.into_iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                write_string(out, key);
                out.push(b':');
                write_value(out, &map[key]).map_err(|e| OutOfRange {
                    path: format!(".{key}{}", e.path),
                    ..e
                })?;
            }
            out.push(b'}');
        }
    }
    Ok(())
}

/// RFC 8785 orders object keys by their UTF-16 code units, which differs from UTF-8 (and so from
/// `BTreeMap`) for characters above U+FFFF.
fn utf16_order(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// A JSON string as RFC 8785 writes it: `"` and `\` escaped, `\b \f \n \r \t` by name, other
/// characters below U+0020 as `\u00xx` (lowercase), everything else as is (U+2028 included).
pub(crate) fn write_string(out: &mut Vec<u8>, s: &str) {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    out.push(b'"');
    let bytes = s.as_bytes();
    let mut start = 0;
    for (i, &b) in bytes.iter().enumerate() {
        let escape: &[u8] = match b {
            b'"' => b"\\\"",
            b'\\' => b"\\\\",
            0x08 => b"\\b",
            0x0c => b"\\f",
            b'\n' => b"\\n",
            b'\r' => b"\\r",
            b'\t' => b"\\t",
            0x00..=0x1f => &[
                b'\\',
                b'u',
                b'0',
                b'0',
                HEX[usize::from(b >> 4)],
                HEX[usize::from(b & 0x0f)],
            ],
            _ => continue,
        };
        out.extend_from_slice(&bytes[start..i]);
        out.extend_from_slice(escape);
        start = i + 1;
    }
    out.extend_from_slice(&bytes[start..]);
    out.push(b'"');
}

/// The canonical JSON of an object whose values are all strings, without building a
/// [`CanonicalValue`]: the Merkle leaves' hot path, written by the same helpers.
pub fn write_string_object(out: &mut Vec<u8>, pairs: &mut [(&str, &str)]) {
    pairs.sort_by(|a, b| utf16_order(a.0, b.0));
    out.push(b'{');
    for (i, (key, value)) in pairs.iter().enumerate() {
        if i > 0 {
            out.push(b',');
        }
        write_string(out, key);
        out.push(b':');
        write_string(out, value);
    }
    out.push(b'}');
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(text: &str) -> serde_json::Value {
        serde_json::from_str(text).unwrap()
    }

    #[test]
    fn negative_zero_is_the_integer_zero_but_a_fraction_is_not() {
        assert_eq!(
            CanonicalValue::try_from(&parse("-0")),
            Ok(CanonicalValue::Int(0))
        );
        assert!(CanonicalValue::try_from(&parse("-0.0")).is_err());
        assert!(CanonicalValue::try_from(&parse("1.0")).is_err());
        assert!(CanonicalValue::try_from(&parse("1e2")).is_err());
    }

    #[test]
    fn integers_beyond_i64_are_out_of_range_not_floats() {
        assert!(CanonicalValue::try_from(&parse("18446744073709551616")).is_err());
        let error = CanonicalValue::try_from(&parse("[99999999999999999999]")).unwrap_err();
        assert!(error.0.contains("outside"), "{error}");
    }

    #[test]
    fn a_lone_surrogate_never_reaches_a_string() {
        assert!(serde_json::from_str::<serde_json::Value>(r#""\ud800""#).is_err());
    }

    #[test]
    fn the_string_object_writer_matches_the_general_encoder() {
        let pairs = [
            ("😀", "a\u{1}b"),
            ("ﬁ", "\"\\"),
            ("a", "\u{2028}"),
            ("", ""),
        ];
        let object = CanonicalValue::Object(
            pairs
                .iter()
                .map(|(k, v)| (k.to_string(), CanonicalValue::Str(v.to_string())))
                .collect(),
        );
        let mut fast = Vec::new();
        write_string_object(&mut fast, &mut pairs.clone());
        assert_eq!(fast, canonical_json(&object).unwrap());
    }

    #[test]
    fn an_out_of_range_int_built_directly_is_refused_with_its_path() {
        assert!(canonical_json(&CanonicalValue::Int(MAX_SAFE_INTEGER + 1)).is_err());
        let nested = CanonicalValue::Object(
            [(
                "a".to_string(),
                CanonicalValue::List(vec![CanonicalValue::Int(i64::MAX)]),
            )]
            .into(),
        );
        let error = canonical_json(&nested).unwrap_err();
        assert!(error.0.starts_with("$.a[0]: integer"), "{error}");
        assert!(canonical_json(&CanonicalValue::Int(i64::MIN)).is_err());
    }
}
