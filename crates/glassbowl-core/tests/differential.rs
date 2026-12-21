//! The Rust core against the Python reference on random raffles and canonical values, written
//! by `packages/glassbowl-draw/scripts/generate_differential.py`. Run with `just differential`;
//! ignored by a plain `cargo test`, as it needs the generated file.

mod common;

use common::{array_of, str_of};
use glassbowl_core::canonical::{CanonicalValue, canonical_json};
use glassbowl_core::raffle::{Entry, RaffleError, replay_json};

const MIN_RAFFLES: usize = 1000;

#[test]
#[ignore = "needs GLASSBOWL_DIFFERENTIAL_CASES from `just differential`"]
fn matches_the_python_reference_on_random_cases() {
    let path = std::env::var("GLASSBOWL_DIFFERENTIAL_CASES").expect("GLASSBOWL_DIFFERENTIAL_CASES");
    let cases: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    let seed = &cases["seed"];
    let raffles = array_of(&cases["raffles"]);
    assert!(
        raffles.len() >= MIN_RAFFLES,
        "only {} raffles (seed {seed})",
        raffles.len()
    );

    for (i, case) in raffles.iter().enumerate() {
        let entries: Vec<Entry> = array_of(&case["entries"])
            .iter()
            .map(|e| Entry::from_json(e).unwrap())
            .collect();
        let result = replay_json(
            str_of(&case["raffleId"]),
            &entries,
            array_of(&case["events"]),
        );
        let got = match result {
            Ok(batches) => {
                serde_json::json!({"batches": batches.iter().map(|b| b.to_json()).collect::<Vec<_>>()})
            }
            Err(RaffleError::Replay(e)) => {
                serde_json::json!({"error": {"eventIndex": e.event_index, "code": e.code.as_str()}})
            }
            Err(RaffleError::Setup(e)) => panic!("raffle {i} (seed {seed}): {e}"),
        };
        let want = match case.get("error") {
            Some(error) => serde_json::json!({"error": error}),
            None => serde_json::json!({"batches": case["batches"]}),
        };
        assert_eq!(got, want, "raffle {i} differs (seed {seed})");
    }

    for (i, case) in array_of(&cases["canonical"]).iter().enumerate() {
        let got = CanonicalValue::try_from(&case["input"])
            .and_then(|v| canonical_json(&v))
            .ok()
            .map(|bytes| String::from_utf8(bytes).unwrap());
        assert_eq!(
            got.as_deref(),
            case["canonical"].as_str(),
            "canonical case {i} differs (seed {seed})"
        );
    }
}
