//! The bundle verifier against the shared bundle cases (`vectors/bundles/cases.json`): the same
//! verdicts as `glassbowl-verify` (`test_verify.py`) and the audit page (`cases.test.ts`), which
//! run the same file. Bundles are read as raw bytes, as a host hands them over.

mod common;

use std::collections::BTreeMap;

use glassbowl_core::verify::{
    Checked, GenuineBeacons, Progress, Sources, Verdict, prepare, verify_bundle,
};
use serde_json::Value;

const RELAYS: usize = 2;
const BEACONS_AT_ONCE: usize = 4;

fn bundle_bytes(name: &str) -> Vec<u8> {
    let path = common::vectors_dir().join("bundles").join(name);
    std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn cases() -> Vec<Value> {
    common::array_of(&common::load("bundles/cases")["cases"]).clone()
}

/// drand's genuine beacons: the ones in the real bundle, by round.
fn genuine() -> BTreeMap<u64, Value> {
    let real: Value = serde_json::from_slice(&bundle_bytes("real.json")).unwrap();
    common::array_of(&real["batches"])
        .iter()
        .filter(|b| !b["beacon"].is_null())
        .map(|b| (b["beacon"]["round"].as_u64().unwrap(), b["beacon"].clone()))
        .collect()
}

/// Relay `relay`'s answer for `round`, as the case's `drand` mode says (the generator's
/// docstring); `None` when it can't be reached.
fn relay_answer(
    mode: &str,
    relay: usize,
    round: u64,
    genuine: &BTreeMap<u64, Value>,
) -> Option<Vec<u8>> {
    let first = *genuine.keys().next().unwrap();
    let mut beacon = genuine.get(&round)?.clone();
    let unreachable = match mode {
        "down" => true,
        "first-only" => round != first,
        "not-first" => round == first,
        _ => false,
    };
    if unreachable {
        return None;
    }
    match mode {
        "truncated" if relay == 0 => return Some(beacon.to_string().as_bytes()[..40].to_vec()),
        "forged" => {
            let signature = beacon["signature"].as_str().unwrap();
            let last = if signature.ends_with('0') { "1" } else { "0" };
            beacon["signature"] = format!("{}{last}", &signature[..signature.len() - 1]).into();
        }
        "wrong-round" => {
            beacon = genuine
                .iter()
                .find(|(r, _)| **r != round)
                .unwrap()
                .1
                .clone()
        }
        _ => {}
    }
    Some(beacon.to_string().into_bytes())
}

/// A host's fetching, simplified: each round from the first relay that serves a genuine copy, four
/// rounds at a time, stopping after a group in which a round failed on every relay. The verdicts
/// don't depend on the order (`web/src/audit/beacons.ts` has the verifiers' own rule).
fn fetch(rounds: &[u64], mode: &str) -> GenuineBeacons {
    let genuine = genuine();
    let mut beacons = GenuineBeacons::new();
    for group in rounds.chunks(BEACONS_AT_ONCE) {
        let mut all_found = true;
        for &round in group {
            let found = (0..RELAYS).any(|relay| {
                relay_answer(mode, relay, round, &genuine)
                    .is_some_and(|body| beacons.accept_relay_answer(round, &body).is_ok())
            });
            all_found &= found;
        }
        if !all_found {
            break;
        }
    }
    beacons
}

fn check(bundle: &[u8], event: Option<&str>, mode: &str) -> Verdict {
    match prepare(bundle, event, &mut |_| {}) {
        Ok(prepared) => {
            let beacons = fetch(&prepared.beacon_rounds(), mode);
            prepared.finish(&beacons, &mut |_| {})
        }
        Err(verdict) => *verdict,
    }
}

#[test]
fn every_case_gets_its_verdict() {
    let cases = cases();
    assert!(cases.len() >= 30);
    for case in &cases {
        let name = common::str_of(&case["name"]);
        let verdict = check(
            &bundle_bytes(common::str_of(&case["bundle"])),
            case["event"].as_str(),
            common::str_of(&case["drand"]),
        );
        let problem = verdict.problem.as_ref().map(|p| p.to_json());
        assert_eq!(
            case["inconclusive"], false,
            "{name}: the crate is never inconclusive"
        );
        assert_eq!(
            verdict.ok(),
            case["ok"].as_bool().unwrap(),
            "{name}: {problem:?}"
        );
        assert_eq!(
            verdict.at(),
            case["at"].as_u64().map(|i| i as usize),
            "{name}: {problem:?}"
        );
        if let Some(beacons) = case["beacons"].as_str() {
            assert_eq!(verdict.beacons.as_str(), beacons, "{name}");
        }
        if let Some(code) = case.get("code") {
            let actual = verdict.problem.as_ref().map(|p| p.code());
            assert_eq!(actual, code.as_str(), "{name}: {problem:?}");
        }
    }
}

#[test]
fn every_bundle_file_is_used() {
    let used: Vec<String> = cases()
        .iter()
        .map(|c| common::str_of(&c["bundle"]).to_owned())
        .collect();
    for file in std::fs::read_dir(common::vectors_dir().join("bundles")).unwrap() {
        let name = file.unwrap().file_name().into_string().unwrap();
        if name != "cases.json" {
            assert!(used.contains(&name), "{name} isn't in cases.json");
        }
    }
}

#[test]
fn a_real_bundle_is_summarised_with_its_head() {
    let bytes = bundle_bytes("real.json");
    let bundle: Value = serde_json::from_slice(&bytes).unwrap();
    let verdict = check(&bytes, None, "up");
    assert!(verdict.ok());
    assert_eq!(
        verdict.summary.batches,
        common::array_of(&bundle["batches"]).len()
    );
    assert_eq!(Some(verdict.upto), bundle["upto"].as_i64());
    let audit = common::array_of(&bundle["audit"]);
    assert_eq!(
        verdict.head.as_deref(),
        audit.last().unwrap()["hash"].as_str()
    );
    let checked = |round, batch| Checked { round, batch };
    assert_eq!(
        verdict.checked,
        [checked(1, 1), checked(2, 1), checked(2, 2), checked(2, 2)]
    );
}

#[test]
fn offline_checks_the_bundles_signatures_without_asking_drand() {
    let verdict = verify_bundle(&bundle_bytes("real.json"), None, &GenuineBeacons::new());
    assert_eq!((verdict.ok(), verdict.beacons), (true, Sources::Bundle));
}

#[test]
fn progress_goes_audit_entries_then_each_batch() {
    let mut steps = Vec::new();
    let prepared = prepare(&bundle_bytes("real.json"), None, &mut |p| steps.push(p)).unwrap();
    let beacons = fetch(&prepared.beacon_rounds(), "up");
    prepared.finish(&beacons, &mut |p| steps.push(p));
    let batches = |done| Progress::Batches { done, total: 4 };
    assert_eq!(
        steps,
        [
            Progress::Audit,
            Progress::Entries,
            batches(0),
            batches(1),
            batches(2),
            batches(3),
            batches(4)
        ]
    );
}

#[test]
fn the_rounds_to_fetch_are_the_revealed_batches_each_once() {
    let prepared = prepare(&bundle_bytes("real.json"), None, &mut |_| {}).unwrap();
    let rounds = prepared.beacon_rounds();
    assert_eq!(rounds.len(), genuine().len());
    assert!(rounds.iter().all(|r| genuine().contains_key(r)));
}

#[test]
fn text_json_cant_carry_is_not_a_bundle() {
    for text in [
        &br#"{"format": "\ud800"}"#[..],
        b"{\"upto\": NaN}",
        b"[1, 2]",
        b"",
        b"\xff",
    ] {
        let verdict = verify_bundle(text, None, &GenuineBeacons::new());
        let code = verdict.problem.as_ref().map(|p| p.code());
        assert_eq!(
            code,
            Some("NOT_A_BUNDLE"),
            "{}",
            String::from_utf8_lossy(text)
        );
        assert_eq!(verdict.at(), None);
    }
}

#[test]
fn a_byte_order_mark_is_allowed() {
    let mut bytes = b"\xef\xbb\xbf".to_vec();
    bytes.extend(bundle_bytes("real.json"));
    assert!(verify_bundle(&bytes, None, &GenuineBeacons::new()).ok());
}

#[test]
fn a_verdict_says_its_problem_as_a_code_with_data() {
    let verdict = check(&bundle_bytes("entry-altered.json"), None, "up");
    let problem = verdict.to_json()["problem"].clone();
    assert_eq!(problem["code"], "ENTRY_ALTERED");
    assert_eq!(problem["entryId"], "E-0005");
    let verdict = check(&bundle_bytes("redraw-rewritten.json"), None, "up");
    let problem = verdict.to_json()["problem"].clone();
    assert_eq!(
        (
            &problem["code"],
            &problem["at"],
            &problem["round"],
            &problem["batch"]
        ),
        (&"WINNERS_MISMATCH".into(), &1.into(), &2.into(), &1.into())
    );
    assert_eq!(problem["position"], 1);
}

#[test]
fn a_relabelled_batch_names_both_numbers() {
    let verdict = check(&bundle_bytes("batch-relabelled.json"), None, "up");
    let problem = verdict.to_json()["problem"].clone();
    assert_eq!(problem["code"], "BATCH_NUMBER_MISMATCH");
    assert_eq!(
        (
            &problem["at"],
            &problem["round"],
            &problem["batch"],
            &problem["publishedRound"],
            &problem["publishedBatch"]
        ),
        (&1.into(), &2.into(), &1.into(), &999.into(), &1.into())
    );
}

/// The verdict codes are listed by hand in three places: kept in step here.
#[test]
fn the_codes_are_the_same_in_the_crate_the_schema_and_the_docs() {
    let root = common::vectors_dir().join("..");
    let read = |path: &str| std::fs::read_to_string(root.join(path)).unwrap();
    let quoted = |text: &str, prefix: &str, suffix: &str| -> Vec<String> {
        text.match_indices(prefix)
            .filter_map(|(at, _)| {
                let rest = &text[at + prefix.len()..];
                let end = rest.find(suffix)?;
                let code = &rest[..end];
                code.bytes()
                    .all(|b| b.is_ascii_uppercase() || b == b'_')
                    .then(|| code.to_owned())
            })
            .collect()
    };
    let crate_codes = quoted(
        &read("crates/glassbowl-core/src/verify/problem.rs"),
        "=> \"",
        "\"",
    );
    let schema: Value =
        serde_json::from_str(&read("vectors/schema/bundles/cases.schema.json")).unwrap();
    let schema_codes: Vec<String> =
        common::array_of(&schema["properties"]["cases"]["items"]["properties"]["code"]["enum"])
            .iter()
            .map(|c| common::str_of(c).to_owned())
            .collect();
    let docs_codes = quoted(&read("docs/product/verification.md"), "\n| `", "` |");
    assert_eq!(crate_codes.len(), 34);
    assert_eq!(schema_codes, crate_codes);
    assert_eq!(docs_codes, crate_codes);
}
