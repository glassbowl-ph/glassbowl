//! Every file in `vectors/`, reproduced exactly: the conformance tests of spec §11. Modelled on
//! `packages/glassbowl-draw-ts/test/vectors.test.ts`.

mod common;

use std::num::NonZeroU64;

use common::{array_of, load, str_of, unhex};
use glassbowl_core::canonical::{CanonicalValue, canonical_json};
use glassbowl_core::hex;
use glassbowl_core::merkle::{entry_leaf, merkle_root};
use glassbowl_core::raffle::{Entry, ErrorCode, RaffleError, parse_event, replay_json};
use glassbowl_core::sampling::{RandomStream, U64Source, first_positions, uniform};
use glassbowl_core::seed::derive_seed;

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

#[test]
fn merkle_trees_and_pools_match() {
    let vectors = load("merkle");
    for (i, case) in array_of(&vectors["treeHashing"]).iter().enumerate() {
        let leaves: Vec<Vec<u8>> = array_of(&case["leaves"])
            .iter()
            .map(|l| unhex(str_of(l)))
            .collect();
        assert_eq!(
            hex::encode(&merkle_root(&leaves).unwrap()),
            str_of(&case["root"]),
            "tree {i}"
        );
    }
    for case in array_of(&vectors["pools"]) {
        let name = str_of(&case["name"]);
        let leaves: Vec<Vec<u8>> = array_of(&case["entries"])
            .iter()
            .map(|e| entry_leaf(str_of(&e["id"]), &string_map(&e["private"])))
            .collect();
        if let Some(expected) = case.get("leaves") {
            let got: Vec<String> = leaves.iter().map(|l| hex::encode(l)).collect();
            let want: Vec<&str> = array_of(expected).iter().map(str_of).collect();
            assert_eq!(got, want, "pool of {name}");
        }
        assert_eq!(
            hex::encode(&merkle_root(&leaves).unwrap()),
            str_of(&case["root"]),
            "pool of {name}"
        );
    }
}

/// Hands out fixed values, as `uniform` vectors give them.
struct Fixed(std::collections::VecDeque<u64>);

impl U64Source for Fixed {
    fn next_u64(&mut self) -> u64 {
        self.0.pop_front().expect("ran out of values")
    }
}

fn u64_of(value: &serde_json::Value) -> u64 {
    str_of(value).parse().unwrap()
}

#[test]
fn sequence_uniform_and_draws_match() {
    let vectors = load("sequence");
    for (i, case) in array_of(&vectors["uniform"]).iter().enumerate() {
        let mut source = Fixed(array_of(&case["u64s"]).iter().map(u64_of).collect());
        let n = NonZeroU64::new(u64_of(&case["n"])).unwrap();
        assert_eq!(
            uniform(&mut source, n),
            u64_of(&case["result"]),
            "uniform case {i}"
        );
        assert!(
            source.0.is_empty(),
            "uniform case {i}: every value given was needed"
        );
    }
    for (i, case) in array_of(&vectors["draws"]).iter().enumerate() {
        let randomness = hex::decode_hash(str_of(&case["beaconRandomness"])).unwrap();
        let commitment = hex::decode_hash(str_of(&case["commitmentHash"])).unwrap();
        let seed = derive_seed(&randomness, &commitment);
        assert_eq!(hex::encode(&seed), str_of(&case["seed"]), "draw {i} seed");
        let mut blocks = RandomStream::new(&seed);
        for block in array_of(&case["blocks"]) {
            assert_eq!(
                hex::encode(&blocks.next_block()),
                str_of(block),
                "draw {i} block"
            );
        }
        let mut values = RandomStream::new(&seed);
        for value in array_of(&case["u64s"]) {
            assert_eq!(values.next_u64(), u64_of(value), "draw {i} u64");
        }
        for order in array_of(&case["orders"]) {
            let positions: Vec<usize> = array_of(&order["positions"])
                .iter()
                .map(|p| p.as_u64().unwrap() as usize)
                .collect();
            let pool_size = order["poolSize"].as_u64().unwrap() as usize;
            assert_eq!(
                first_positions(&seed, pool_size, positions.len()).unwrap(),
                positions,
                "draw {i}"
            );
        }
    }
}

fn string_map(value: &serde_json::Value) -> std::collections::BTreeMap<String, String> {
    value
        .as_object()
        .expect("an object")
        .iter()
        .map(|(k, v)| (k.clone(), str_of(v).to_owned()))
        .collect()
}

#[test]
fn every_vector_file_is_covered_here() {
    let mut files: Vec<String> = std::fs::read_dir(common::vectors_dir())
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.ends_with(".json"))
        .collect();
    files.sort();
    assert_eq!(
        files,
        [
            "canonical.json",
            "merkle.json",
            "raffle.json",
            "sequence.json"
        ]
    );
    for file in files {
        assert_eq!(
            str_of(&load(file.trim_end_matches(".json"))["algorithm"]),
            glassbowl_core::ALGORITHM,
            "{file}"
        );
    }
}

#[test]
fn raffle_cases_replay_to_the_published_batches_or_errors() {
    let vectors = load("raffle");
    let raffle_id = str_of(&vectors["raffleId"]);
    let entries: Vec<Entry> = array_of(&vectors["entries"])
        .iter()
        .map(|e| Entry::from_json(e).unwrap())
        .collect();
    for case in array_of(&vectors["cases"]) {
        let name = str_of(&case["name"]);
        let result = replay_json(raffle_id, &entries, array_of(&case["events"]));
        match case.get("error") {
            Some(expected) => {
                let Err(RaffleError::Replay(error)) = result else {
                    panic!("{name}: expected an error, got {result:?}")
                };
                let got = serde_json::json!({"eventIndex": error.event_index, "code": error.code.as_str()});
                assert_eq!(&got, expected, "{name}");
            }
            None => {
                let batches = result.unwrap_or_else(|e| panic!("{name}: {e}"));
                let got: Vec<serde_json::Value> = batches.iter().map(|b| b.to_json()).collect();
                assert_eq!(&serde_json::Value::from(got), &case["batches"], "{name}");
            }
        }
    }
}

#[test]
fn invalid_events_are_refused_as_invalid() {
    let vectors = load("raffle");
    for case in array_of(&vectors["invalidEvents"]) {
        let name = str_of(&case["name"]);
        let error = parse_event(&case["event"]).expect_err(name);
        assert_eq!(error.code, ErrorCode::InvalidEvent, "{name}");
    }
}
