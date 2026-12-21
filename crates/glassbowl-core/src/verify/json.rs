//! Comparing JSON values as the reference does (`verify.py` `_same_json`).

use serde_json::Value;

use crate::canonical::{CanonicalJsonError, CanonicalValue, canonical_json};

/// Whether two values have the same canonical JSON, where `null` (or a missing field, `None`)
/// counts as a value like any other. A value canonical JSON refuses (a fraction, an integer out
/// of range) is never the same as anything.
pub fn same_json(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (null_free(a), null_free(b)) {
        (Ok(a), Ok(b)) => matches!(
            (canonical_json(&a), canonical_json(&b)),
            (Ok(a), Ok(b)) if a == b
        ),
        _ => false,
    }
}

/// Canonical JSON refuses `null`; for comparing, it stands in as `{"\u0000null": true}`.
fn null_free(value: Option<&Value>) -> Result<CanonicalValue, CanonicalJsonError> {
    Ok(match value {
        None | Some(Value::Null) => {
            CanonicalValue::Object([("\u{0}null".to_owned(), CanonicalValue::Bool(true))].into())
        }
        Some(Value::Array(items)) => CanonicalValue::List(
            items
                .iter()
                .map(|v| null_free(Some(v)))
                .collect::<Result<_, _>>()?,
        ),
        Some(Value::Object(map)) => CanonicalValue::Object(
            map.iter()
                .map(|(k, v)| Ok((k.clone(), null_free(Some(v))?)))
                .collect::<Result<_, _>>()?,
        ),
        Some(other) => CanonicalValue::try_from(other)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(text: &str) -> Value {
        serde_json::from_str(text).unwrap()
    }

    #[test]
    fn compares_by_canonical_form() {
        assert!(same_json(
            Some(&parse(r#"{"b":1,"a":[true,"x"]}"#)),
            Some(&parse(r#"{"a":[true,"x"],"b":1}"#))
        ));
        assert!(same_json(Some(&parse("-0")), Some(&parse("0"))));
        assert!(!same_json(Some(&parse("1")), Some(&parse("true"))));
        assert!(!same_json(Some(&parse("1")), Some(&parse(r#""1""#))));
    }

    #[test]
    fn null_and_missing_are_values() {
        assert!(same_json(None, Some(&Value::Null)));
        assert!(same_json(Some(&parse("[null]")), Some(&parse("[null]"))));
        assert!(!same_json(None, Some(&parse("0"))));
    }

    #[test]
    fn a_value_canonical_json_refuses_matches_nothing() {
        assert!(!same_json(Some(&parse("1.0")), Some(&parse("1.0"))));
        assert!(!same_json(
            Some(&parse("9007199254740992")),
            Some(&parse("9007199254740992"))
        ));
    }
}
