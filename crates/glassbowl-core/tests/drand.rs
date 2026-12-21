//! quicknet verification against genuine rounds and tampered ones (`test_drand.py`,
//! `drand.test.ts`), from the Python suite's fixtures.

use glassbowl_core::drand::{
    BeaconError, GENESIS_TIME, RelayAnswerError, parse_relay_answer, round_time,
    signature_is_valid, verify_beacon,
};
use glassbowl_core::hex;

struct Round {
    round: u64,
    signature: Vec<u8>,
    randomness: [u8; 32],
}

fn fixture_text(round: u64) -> String {
    let path = format!(
        "{}/../../packages/glassbowl-draw/tests/fixtures/drand_round_{round}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read_to_string(path).unwrap()
}

fn fixture(round: u64) -> Round {
    let data: serde_json::Value = serde_json::from_str(&fixture_text(round)).unwrap();
    Round {
        round: data["round"].as_u64().unwrap(),
        signature: hex::decode(data["signature"].as_str().unwrap()).unwrap(),
        randomness: hex::decode_hash(data["randomness"].as_str().unwrap()).unwrap(),
    }
}

#[test]
fn genuine_rounds_verify() {
    for number in [1000, 34_839_863] {
        let r = fixture(number);
        assert_eq!(r.round, number);
        let beacon = verify_beacon(r.round, &r.signature, &r.randomness).unwrap();
        assert_eq!(beacon.randomness, r.randomness);
    }
}

#[test]
fn another_round_with_the_same_signature_fails() {
    let r = fixture(1000);
    assert_eq!(
        verify_beacon(1001, &r.signature, &r.randomness),
        Err(BeaconError::InvalidSignature { round: 1001 })
    );
}

#[test]
fn a_tampered_signature_fails_whatever_the_randomness() {
    let r = fixture(1000);
    let mut tampered = r.signature.clone();
    *tampered.last_mut().unwrap() ^= 1;
    assert_eq!(
        verify_beacon(1000, &tampered, &r.randomness),
        Err(BeaconError::RandomnessMismatch { round: 1000 })
    );
    let matching: [u8; 32] = sha2_digest(&tampered);
    assert_eq!(
        verify_beacon(1000, &tampered, &matching),
        Err(BeaconError::InvalidSignature { round: 1000 })
    );
}

#[test]
fn randomness_must_be_the_hash_of_the_signature() {
    let r = fixture(1000);
    assert_eq!(
        verify_beacon(1000, &r.signature, &[0; 32]),
        Err(BeaconError::RandomnessMismatch { round: 1000 })
    );
}

#[test]
fn malformed_signatures_are_invalid() {
    // x = 4 is on the curve but outside the G1 subgroup (spec §6); 0xc0… is the point at infinity.
    let mut off_subgroup = vec![0x80];
    off_subgroup.extend([0; 46]);
    off_subgroup.push(4);
    let mut infinity = vec![0xc0];
    infinity.extend([0; 47]);
    for signature in [vec![], vec![0; 48], infinity, vec![1; 96], off_subgroup] {
        assert!(
            !signature_is_valid(1000, &signature),
            "{}",
            hex::encode(&signature)
        );
    }
}

#[test]
fn round_zero_never_verifies() {
    let r = fixture(1000);
    assert!(!signature_is_valid(0, &r.signature));
}

fn sha2_digest(bytes: &[u8]) -> [u8; 32] {
    use sha2::Digest;
    sha2::Sha256::digest(bytes).into()
}

#[test]
fn a_signature_must_be_exactly_48_bytes() {
    // Bytes after a valid point must not pass: the randomness is SHA-256 of the whole signature,
    // so a relay could otherwise make as many "genuine" beacons for one round as it liked.
    let r = fixture(1000);
    let mut longer = r.signature.clone();
    longer.push(0);
    assert!(!signature_is_valid(1000, &longer));
    assert_eq!(
        verify_beacon(1000, &longer, &sha2_digest(&longer)),
        Err(BeaconError::InvalidSignature { round: 1000 })
    );
    assert!(!signature_is_valid(1000, &r.signature[..47]));
}

#[test]
fn rounds_come_out_every_three_seconds_from_genesis() {
    assert_eq!(round_time(1), GENESIS_TIME);
    assert_eq!(round_time(1000), GENESIS_TIME + 999 * 3);
}

#[test]
fn a_relays_genuine_answer_is_read_and_checked() {
    let beacon = parse_relay_answer(fixture_text(1000).as_bytes(), 1000).unwrap();
    assert_eq!(beacon.randomness, fixture(1000).randomness);
    let mut with_bom = b"\xef\xbb\xbf".to_vec();
    with_bom.extend(fixture_text(1000).as_bytes());
    assert!(parse_relay_answer(&with_bom, 1000).is_ok());
}

#[test]
fn a_relays_answer_for_another_round_or_cut_short_is_passed_over() {
    let text = fixture_text(1000);
    assert_eq!(
        parse_relay_answer(text.as_bytes(), 1001),
        Err(RelayAnswerError::WrongRound {
            asked: 1001,
            got: 1000
        })
    );
    assert_eq!(
        parse_relay_answer(&text.as_bytes()[..40], 1000),
        Err(RelayAnswerError::Malformed)
    );
}

#[test]
fn a_round_must_be_a_json_integer() {
    let mut data: serde_json::Value = serde_json::from_str(&fixture_text(1000)).unwrap();
    for round in [
        r#""1000""#,
        "true",
        "1000.0",
        "1e3",
        "0",
        "-1",
        "18446744073709551616",
    ] {
        data["round"] = serde_json::from_str(round).unwrap();
        assert_eq!(
            parse_relay_answer(data.to_string().as_bytes(), 1000),
            Err(RelayAnswerError::Malformed),
            "{round}"
        );
    }
}

#[test]
fn a_forged_answer_is_not_genuine() {
    let mut data: serde_json::Value = serde_json::from_str(&fixture_text(1000)).unwrap();
    let signature = data["signature"].as_str().unwrap().to_owned();
    let last = if signature.ends_with('0') { "1" } else { "0" };
    data["signature"] = format!("{}{last}", &signature[..signature.len() - 1]).into();
    assert!(matches!(
        parse_relay_answer(data.to_string().as_bytes(), 1000),
        Err(RelayAnswerError::NotGenuine(_))
    ));
}
