//! Every file in `vectors/`, reproduced exactly: the conformance tests of spec §11. Modelled on
//! `packages/glassbowl-draw-ts/test/vectors.test.ts`.

mod common;

use common::{array_of, load, str_of};
use glassbowl_core::canonical::{CanonicalValue, canonical_json};

#[test]
fn canonical_accept_cases_are_byte_identical() {
    let vectors = load("canonical");
    for case in array_of(&vectors["accept"]) {
        let name = str_of(&case["name"]);
        let value =
            CanonicalValue::try_from(&case["input"]).unwrap_or_else(|e| panic!("{name}: {e}"));
        let bytes = canonical_json(&value).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(
            String::from_utf8(bytes).unwrap(),
            str_of(&case["canonical"]),
            "{name}"
        );
    }
}

#[test]
fn canonical_reject_cases_are_refused() {
    let vectors = load("canonical");
    for case in array_of(&vectors["reject"]) {
        let name = str_of(&case["name"]);
        let refused = CanonicalValue::try_from(&case["input"]).and_then(|v| canonical_json(&v));
        assert!(refused.is_err(), "{name}: accepted");
    }
}
