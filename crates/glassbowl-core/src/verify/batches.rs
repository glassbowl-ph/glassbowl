//! One batch: what was locked in and when, what the draw gave, then the random number it used
//! (`verify.py` `_check_batch` and the checks it calls), in the browser's order.

use serde_json::{Value, json};

use super::beacons::GenuineBeacons;
use super::bundle::{BeaconCopy, Bundle, Published, Record};
use super::draws::draw_records;
use super::json::same_json;
use super::problem::{BatchRef, Problem};
use crate::drand::{Beacon, round_time, verify_beacon};
use crate::hex;
use crate::raffle::Batch;

/// How far before its drand round a reveal may be logged: the server's clock can be a little
/// behind drand's. A commit gets no such allowance: it must come before its round.
const REVEAL_CLOCK_SLACK_MS: i128 = 5000;

/// Where one random number was confirmed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    Drand,
    Bundle,
}

/// What checking one batch found: where its random number was confirmed (if it was revealed,
/// and as far as the check got), and the first problem.
pub struct BatchCheck {
    pub source: Option<Source>,
    pub revealed: bool,
    pub problem: Option<Problem>,
}

pub fn check_batch(
    bundle: &Bundle,
    index: usize,
    replayed: &Batch,
    beacons: &GenuineBeacons,
) -> BatchCheck {
    let published = &bundle.batches[index];
    let at = BatchRef {
        index,
        round: replayed.round,
        batch: replayed.batch,
        beacon_round: replayed.commitment.beacon_round,
    };
    let about = records_about(bundle, index);
    let reveal = reveal_of(&about);
    let mut check = BatchCheck {
        source: None,
        revealed: reveal.is_some(),
        problem: None,
    };
    let outcome = check_commitment(published, &about, replayed, &at)
        .and_then(|()| check_numbers(published, &at))
        .and_then(|()| check_outcome(published, replayed, &at))
        .and_then(|()| {
            let Some((used, revealed_at)) = reveal else {
                return Ok(());
            };
            let (genuine, source) = confirm_beacon(published, revealed_at, beacons, &at)?;
            check.source = Some(source);
            check_randomness_used(published, used, &genuine, &at)
        });
    check.problem = outcome.err();
    check
}

fn round_ms(round: i64) -> i128 {
    // Replay only accepts beacon rounds ≥ 1.
    i128::from(round_time(round.max(1) as u64)) * 1000
}

fn check_commitment(
    published: &Published,
    about: &[&Record],
    replayed: &Batch,
    at: &BatchRef,
) -> Result<(), Problem> {
    let hash = hex::encode(&replayed.commitment_hash);
    let commitment = replayed.commitment.to_canonical().to_json();
    if !same_json(Some(published.commitment), Some(&commitment))
        || published.commitment_hash != hash
    {
        return Err(Problem::CommitmentMismatch { batch: at.clone() });
    }
    let commit = about.iter().find(|r| r.record_type == "draw.commit");
    let Some(commit) =
        commit.filter(|c| same_json(c.payload.get("commitmentHash"), Some(&Value::from(hash))))
    else {
        return Err(Problem::CommitNotLogged { batch: at.clone() });
    };
    if i128::from(commit.at_ms) >= round_ms(at.beacon_round) {
        return Err(Problem::CommittedLate { batch: at.clone() });
    }
    Ok(())
}

/// The batch's own labels, which the audit page shows, must be the replayed batch's: the
/// commitment covers its own copy of the numbers, not these.
fn check_numbers(published: &Published, at: &BatchRef) -> Result<(), Problem> {
    if published.round != at.round || published.batch != at.batch {
        return Err(Problem::BatchNumberMismatch {
            batch: at.clone(),
            published_round: published.round,
            published_batch: published.batch,
        });
    }
    Ok(())
}

fn check_outcome(published: &Published, replayed: &Batch, at: &BatchRef) -> Result<(), Problem> {
    let status = replayed.status.as_str();
    if published.status != status {
        return Err(Problem::StatusMismatch {
            batch: at.clone(),
            published: published.status.to_owned(),
            replayed: status.to_owned(),
        });
    }
    let winners: Vec<String> = replayed.winners.iter().map(|w| w.to_string()).collect();
    if !same_json(Some(published.winners), Some(&json!(winners))) {
        // The shape check has made the published winners a list of text.
        let published: Vec<String> = published
            .winners
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|w| w.as_str().map(str::to_owned))
            .collect();
        let differs = |k: &usize| published.get(*k) != winners.get(*k);
        let position = (0..published.len().max(winners.len()))
            .find(differs)
            .unwrap_or(0)
            + 1;
        return Err(Problem::WinnersMismatch {
            batch: at.clone(),
            position,
            published,
            replayed: winners,
        });
    }
    let replacements: Vec<Value> = replayed
        .replacements
        .iter()
        .map(|r| json!({ "entryId": &*r.entry_id, "replacedBy": &*r.replaced_by, "reason": r.reason }))
        .collect();
    if !same_json(
        Some(published.replacements),
        Some(&Value::Array(replacements)),
    ) || published.void_reason != replayed.void_reason.as_deref()
    {
        return Err(Problem::RedrawsMismatch { batch: at.clone() });
    }
    Ok(())
}

/// drand's genuine beacon for the batch's round, revealed no earlier than that round: confirmed
/// by drand's relays or, failing that, the bundle's signed copy.
fn confirm_beacon(
    published: &Published,
    revealed_at: i64,
    beacons: &GenuineBeacons,
    at: &BatchRef,
) -> Result<(Beacon, Source), Problem> {
    let round = at.beacon_round;
    if i128::from(revealed_at) < round_ms(round) - REVEAL_CLOCK_SLACK_MS {
        return Err(Problem::RevealedEarly { batch: at.clone() });
    }
    let copy = published.beacon.as_ref();
    if let Some(copy) = copy.filter(|c| c.round != round) {
        return Err(Problem::BeaconCopyWrongRound {
            batch: at.clone(),
            copy_round: copy.round,
        });
    }
    let from_drand = u64::try_from(round).ok().and_then(|r| beacons.get(r));
    // The bundle's own copy of drand's signature has to be genuine too: an exported bundle is
    // meant to verify offline.
    if let (Some(copy), Some(genuine)) = (copy, from_drand)
        && copy.signature != hex::encode(&genuine.signature)
    {
        return Err(Problem::BeaconSignatureNotDrands { batch: at.clone() });
    }
    if let Some(genuine) = from_drand {
        return Ok((genuine.clone(), Source::Drand));
    }
    copy.and_then(|c| signed_in_bundle(c, round))
        .map(|signed| (signed, Source::Bundle))
        .ok_or_else(|| Problem::BeaconUnconfirmed { batch: at.clone() })
}

fn signed_in_bundle(copy: &BeaconCopy, round: i64) -> Option<Beacon> {
    let signature = hex::decode_loose(copy.signature)?;
    let randomness: [u8; 32] = hex::decode_loose(copy.randomness)?.try_into().ok()?;
    verify_beacon(u64::try_from(round).ok()?, &signature, &randomness).ok()
}

/// The random number the reveal used, and the bundle's copy of it, are drand's.
fn check_randomness_used(
    published: &Published,
    used: &str,
    genuine: &Beacon,
    at: &BatchRef,
) -> Result<(), Problem> {
    let drand = hex::encode(&genuine.randomness);
    let copy = published.beacon.as_ref().map(|c| c.randomness);
    if drand == used && copy == Some(used) {
        return Ok(());
    }
    Err(Problem::RandomnessMismatch {
        batch: at.clone(),
        used: used.to_owned(),
        drand,
    })
}

/// The audit records about the `index`-th commitment: its commit and everything up to the next
/// commit (reveal, redraws, void), disqualifications left out. Batch numbers repeat after a void,
/// so it's by position.
fn records_about<'b, 'a>(bundle: &'b Bundle<'a>, index: usize) -> Vec<&'b Record<'a>> {
    let draws = draw_records(bundle);
    let commits: Vec<usize> = (0..draws.len())
        .filter(|&i| draws[i].record_type == "draw.commit")
        .collect();
    let Some(&start) = commits.get(index) else {
        return Vec::new();
    };
    let end = commits.get(index + 1).copied().unwrap_or(draws.len());
    draws[start..end]
        .iter()
        .copied()
        .filter(|r| r.record_type != "draw.disqualify")
        .collect()
}

/// The batch's random number and when its reveal was logged, if it used one.
fn reveal_of<'a>(about: &[&Record<'a>]) -> Option<(&'a str, i64)> {
    let record = about.iter().find(|r| r.record_type == "draw.reveal")?;
    let randomness = record
        .payload
        .get("event")?
        .get("beaconRandomness")?
        .as_str()?;
    Some((randomness, record.at_ms))
}
