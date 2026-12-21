//! drand's beacon for every round the bundle's revealed batches used, as both current verifiers
//! fetch them (`verify.py` `_drand_beacons`): four rounds at a time, each from the first relay
//! that serves a genuine copy.

use std::thread;

use glassbowl_core::verify::GenuineBeacons;

use crate::relays::{RELAYS, Transport, relay_url};

/// Rounds asked for at once, as the audit page does.
pub const BEACONS_AT_ONCE: usize = 4;

/// The genuine beacons drand's relays serve for `rounds`. Rounds no relay serves are left out;
/// after a group in which one round failed on every relay, drand is taken to be out of reach and
/// later rounds aren't asked for.
pub fn fetch_beacons(rounds: &[u64], transport: &Transport<'_>) -> GenuineBeacons {
    let mut found = GenuineBeacons::new();
    for group in rounds.chunks(BEACONS_AT_ONCE) {
        let answers: Vec<Option<GenuineBeacons>> = thread::scope(|scope| {
            let workers: Vec<_> = group
                .iter()
                .map(|&round| scope.spawn(move || from_relays(round, transport)))
                .collect();
            workers
                .into_iter()
                .map(|w| w.join().ok().flatten())
                .collect()
        });
        let all_answered = answers.iter().all(Option::is_some);
        answers
            .into_iter()
            .flatten()
            .for_each(|beacons| found.extend(beacons));
        if !all_answered {
            break;
        }
    }
    found
}

/// The round from the first relay that serves a genuine copy. A relay can withhold a beacon,
/// never forge one: a copy that doesn't verify, or an answer cut short, is passed over.
fn from_relays(round: u64, transport: &Transport<'_>) -> Option<GenuineBeacons> {
    RELAYS.iter().find_map(|relay| {
        let body = transport(&relay_url(relay, round)).ok()?;
        let mut beacons = GenuineBeacons::new();
        beacons.accept_relay_answer(round, &body).ok()?;
        Some(beacons)
    })
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;
    use crate::relays::FetchError;

    #[test]
    fn once_drand_is_out_of_reach_later_groups_arent_asked_for() {
        let asked = Mutex::new(Vec::new());
        let down = |url: &str| -> Result<Vec<u8>, FetchError> {
            asked
                .lock()
                .unwrap()
                .push(url.rsplit('/').next().unwrap().parse::<u64>().unwrap());
            Err(FetchError::Http("unreachable".into()))
        };
        let rounds: Vec<u64> = (100..106).collect();
        let found = fetch_beacons(&rounds, &down);
        assert!(!found.contains(100));
        let mut asked = asked.into_inner().unwrap();
        asked.sort_unstable();
        asked.dedup();
        assert_eq!(
            asked,
            (100..100 + BEACONS_AT_ONCE as u64).collect::<Vec<_>>()
        );
    }

    #[test]
    fn an_answer_that_isnt_a_beacon_is_passed_over() {
        let junk = |_: &str| -> Result<Vec<u8>, FetchError> { Ok(b"{\"round\": 1}".to_vec()) };
        assert!(!fetch_beacons(&[1], &junk).contains(1));
    }
}
