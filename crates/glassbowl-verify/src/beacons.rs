//! drand's beacon for every round the bundle's revealed batches used, fetched by the same rule as
//! the audit page (`web/src/audit/beacons.ts`):
//!
//! - up to [`ROUNDS_IN_FLIGHT`] rounds at a time, the next starting as soon as one settles;
//! - each round asks one relay, in turn (round i starts at `RELAYS[i % 4]`), and the next relay
//!   only once that one fails (no answer, an error, or an answer that isn't drand's genuine
//!   beacon) or hasn't answered within [`HEDGE_AFTER`];
//! - the first genuine answer settles the round; later answers for it are ignored;
//! - once a round has failed on every relay, drand is taken to be out of reach and no new rounds
//!   start.

use std::panic::{self, AssertUnwindSafe};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

use glassbowl_core::verify::GenuineBeacons;

use crate::relays::{FetchError, RELAYS, Transport, relay_url};

/// Rounds being fetched at once, as the audit page does.
pub const ROUNDS_IN_FLIGHT: usize = 8;
/// How long a round waits for a relay before asking the next one as well.
pub const HEDGE_AFTER: Duration = Duration::from_millis(500);

/// A relay's answer for a round, from a request's thread.
type Answer = (u64, Result<Vec<u8>, FetchError>);

/// A round being fetched: `first` is its place in the order, which picks its first relay.
struct Asking {
    round: u64,
    first: usize,
    asked: usize,
    failed: usize,
    hedge_at: Option<Instant>,
}

impl Asking {
    fn new(round: u64, first: usize) -> Self {
        Self {
            round,
            first,
            asked: 0,
            failed: 0,
            hedge_at: None,
        }
    }

    /// The next relay to ask, counting this as asking it; the hedge timer restarts while a
    /// relay is left to ask after it.
    fn next_relay(&mut self) -> &'static str {
        let relay = RELAYS[(self.first + self.asked) % RELAYS.len()];
        self.asked += 1;
        self.hedge_at = (self.asked < RELAYS.len()).then(|| Instant::now() + HEDGE_AFTER);
        relay
    }
}

/// The genuine beacons drand's relays serve for `rounds`. Rounds no relay serves are left out.
///
/// Requests can't be cancelled, so a relay still answering after its round settled keeps its
/// thread until its own deadline ([`crate::relays::RELAY_TIMEOUT`]); this returns once they end.
pub fn fetch_beacons(rounds: &[u64], transport: &Transport<'_>) -> GenuineBeacons {
    let mut found = GenuineBeacons::new();
    let (tx, rx) = mpsc::channel::<Answer>();
    thread::scope(|scope| {
        let ask = |asking: &mut Asking| {
            let (round, relay, tx) = (asking.round, asking.next_relay(), tx.clone());
            scope.spawn(move || {
                // A request that panics is a failed request, as a relay that didn't answer: the
                // loop waits for every request to report, so each must.
                let body =
                    panic::catch_unwind(AssertUnwindSafe(|| transport(&relay_url(relay, round))))
                        .unwrap_or_else(|_| Err(FetchError::Http("the request panicked".into())));
                // The loop may have finished with this round already; nothing to tell it then.
                let _ = tx.send((round, body));
            });
        };
        let mut in_flight: Vec<Asking> = Vec::new();
        let mut next = 0;
        let mut out_of_reach = false;
        loop {
            while !out_of_reach && in_flight.len() < ROUNDS_IN_FLIGHT && next < rounds.len() {
                let mut asking = Asking::new(rounds[next], next);
                ask(&mut asking);
                in_flight.push(asking);
                next += 1;
            }
            if in_flight.is_empty() {
                break;
            }
            let now = Instant::now();
            for asking in &mut in_flight {
                if asking.hedge_at.is_some_and(|at| at <= now) {
                    ask(asking);
                }
            }
            // Every request ends by its deadline and this loop holds a sender, so waiting can
            // neither hang nor find the channel closed.
            let answer = match in_flight.iter().filter_map(|a| a.hedge_at).min() {
                Some(at) => match rx.recv_timeout(at.saturating_duration_since(Instant::now())) {
                    Ok(answer) => answer,
                    Err(RecvTimeoutError::Timeout) => continue,
                    Err(RecvTimeoutError::Disconnected) => unreachable!("the loop holds a sender"),
                },
                None => rx.recv().expect("the loop holds a sender"),
            };
            let (round, body) = answer;
            let Some(at) = in_flight.iter().position(|a| a.round == round) else {
                continue; // a round already settled
            };
            // A relay can withhold a beacon, never forge one: a copy that doesn't verify, or an
            // answer cut short, counts as a failure.
            if body.is_ok_and(|body| found.accept_relay_answer(round, &body).is_ok()) {
                in_flight.swap_remove(at);
                continue;
            }
            let asking = &mut in_flight[at];
            asking.failed += 1;
            if asking.failed == RELAYS.len() {
                in_flight.swap_remove(at);
                out_of_reach = true;
            } else if asking.asked < RELAYS.len() {
                ask(asking);
            }
        }
    });
    found
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::sync::Mutex;

    use serde_json::Value;

    use super::*;

    /// drand's genuine beacons, as relays serve them: the ones in the real bundle, by round.
    fn genuine() -> BTreeMap<u64, Vec<u8>> {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../vectors/bundles/real.json"
        );
        let real: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        real["batches"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|b| !b["beacon"].is_null())
            .map(|b| {
                let beacon = &b["beacon"];
                (
                    beacon["round"].as_u64().unwrap(),
                    beacon.to_string().into_bytes(),
                )
            })
            .collect()
    }

    /// Requests as (relay, round, when), and a transport answering with `answer(relay, round)`.
    struct Relays {
        started: Instant,
        asked: Mutex<Vec<(usize, u64, Duration)>>,
    }

    impl Relays {
        fn new() -> Self {
            Self {
                started: Instant::now(),
                asked: Mutex::new(Vec::new()),
            }
        }

        fn transport<'a>(
            &'a self,
            answer: impl Fn(usize, u64) -> Result<Vec<u8>, FetchError> + Sync + 'a,
        ) -> impl Fn(&str) -> Result<Vec<u8>, FetchError> + Sync + 'a {
            move |url: &str| {
                let relay = RELAYS
                    .iter()
                    .position(|r| url.starts_with(&format!("https://{r}/")))
                    .expect("a relay's URL");
                let round: u64 = url.rsplit('/').next().unwrap().parse().unwrap();
                let when = self.started.elapsed();
                self.asked.lock().unwrap().push((relay, round, when));
                answer(relay, round)
            }
        }

        fn asked(&self) -> Vec<(usize, u64, Duration)> {
            self.asked.lock().unwrap().clone()
        }
    }

    fn down() -> Result<Vec<u8>, FetchError> {
        Err(FetchError::Http("unreachable".into()))
    }

    #[test]
    fn with_drand_healthy_each_round_is_one_request_the_relays_taken_in_turn() {
        let genuine = genuine();
        let rounds: Vec<u64> = genuine.keys().copied().collect();
        let relays = Relays::new();
        let found = fetch_beacons(
            &rounds,
            &relays.transport(|_, round| Ok(genuine[&round].clone())),
        );
        assert!(rounds.iter().all(|&r| found.contains(r)));
        let mut asked: Vec<(usize, u64)> = relays
            .asked()
            .iter()
            .map(|&(relay, round, _)| (relay, round))
            .collect();
        asked.sort_unstable_by_key(|&(_, round)| round);
        let expected: Vec<(usize, u64)> = rounds
            .iter()
            .enumerate()
            .map(|(i, &r)| (i % RELAYS.len(), r))
            .collect();
        assert_eq!(asked, expected);
    }

    #[test]
    fn a_relay_that_is_down_costs_a_second_request_not_the_round() {
        let genuine = genuine();
        let rounds: Vec<u64> = genuine.keys().copied().collect();
        let relays = Relays::new();
        let answer = |relay, round| {
            if relay == 1 {
                down()
            } else {
                Ok(genuine[&round].clone())
            }
        };
        let found = fetch_beacons(&rounds, &relays.transport(answer));
        assert!(rounds.iter().all(|&r| found.contains(r)));
        assert_eq!(relays.asked().len(), rounds.len() + 1);
    }

    #[test]
    fn a_forged_answer_is_passed_over_for_the_next_relay() {
        let genuine = genuine();
        let rounds: Vec<u64> = genuine.keys().copied().collect();
        let other = |round| {
            genuine
                .iter()
                .find(|(r, _)| **r != round)
                .unwrap()
                .1
                .clone()
        };
        let relays = Relays::new();
        let answer = |relay, round| {
            Ok(if relay == 0 {
                other(round)
            } else {
                genuine[&round].clone()
            })
        };
        let found = fetch_beacons(&rounds, &relays.transport(answer));
        assert!(rounds.iter().all(|&r| found.contains(r)));
    }

    #[test]
    fn a_slow_relay_gets_company_after_the_hedge_delay() {
        let genuine = genuine();
        let round = *genuine.keys().next().unwrap();
        let relays = Relays::new();
        let answer = |relay, round| {
            if relay == 0 {
                thread::sleep(Duration::from_millis(1200));
            }
            Ok(genuine[&round].clone())
        };
        let found = fetch_beacons(&[round], &relays.transport(answer));
        assert!(found.contains(round));
        let asked = relays.asked();
        assert_eq!(asked.len(), 2, "{asked:?}");
        // Timed from the fetch's start, which is before the hedge timer started, so a late
        // first thread can't shorten it.
        let gap = asked[1].2;
        assert!(
            gap >= HEDGE_AFTER && gap < Duration::from_millis(1000),
            "{gap:?}"
        );
    }

    #[test]
    fn a_request_that_panics_counts_as_a_failure() {
        let genuine = genuine();
        let round = *genuine.keys().next().unwrap();
        let relays = Relays::new();
        let answer = |relay, round| {
            assert_ne!(relay, 0, "relay 0 breaks");
            Ok(genuine[&round].clone())
        };
        let found = fetch_beacons(&[round], &relays.transport(answer));
        assert!(found.contains(round));
        assert_eq!(relays.asked().len(), 2);
    }

    #[test]
    fn once_drand_is_out_of_reach_only_the_first_window_is_asked_for() {
        let relays = Relays::new();
        let rounds: Vec<u64> = (100..120).collect();
        let found = fetch_beacons(&rounds, &relays.transport(|_, _| down()));
        assert!(!found.contains(100));
        let asked = relays.asked();
        let mut asked_rounds: Vec<u64> = asked.iter().map(|&(_, round, _)| round).collect();
        asked_rounds.sort_unstable();
        asked_rounds.dedup();
        assert_eq!(
            asked_rounds,
            (100..100 + ROUNDS_IN_FLIGHT as u64).collect::<Vec<_>>()
        );
        assert_eq!(asked.len(), ROUNDS_IN_FLIGHT * RELAYS.len());
    }

    #[test]
    fn an_answer_that_isnt_a_beacon_is_passed_over() {
        let junk = |_: &str| -> Result<Vec<u8>, FetchError> { Ok(b"{\"round\": 1}".to_vec()) };
        assert!(!fetch_beacons(&[1], &junk).contains(1));
    }
}
