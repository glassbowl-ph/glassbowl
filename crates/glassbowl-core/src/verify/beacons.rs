//! drand's genuine beacons, as the host fetched them. The crate never sees a URL: the host asks
//! drand's relays (in its own order, as many at once as it likes, stopping when drand is out of
//! reach) and hands over each relay's raw answer, which is believed only if it verifies.

use std::collections::BTreeMap;

use crate::drand::{Beacon, RelayAnswerError, parse_relay_answer};

/// Genuine beacons by round. They never change, so a host can keep one for its lifetime: a check
/// after the next batch then fetches only the new round.
#[derive(Clone, Debug, Default)]
pub struct GenuineBeacons {
    by_round: BTreeMap<u64, Beacon>,
}

impl GenuineBeacons {
    pub fn new() -> Self {
        Self::default()
    }

    /// Keep a relay's answer for `round` if it's drand's genuine beacon for that round. On an
    /// error, ask the next relay: a relay can withhold a beacon, never forge one.
    pub fn accept_relay_answer(&mut self, round: u64, body: &[u8]) -> Result<(), RelayAnswerError> {
        let beacon = parse_relay_answer(body, round)?;
        self.by_round.insert(round, beacon);
        Ok(())
    }

    /// Keep every beacon `other` holds (all genuine: that's the only way in), as a host does
    /// when it checks rounds on several threads.
    pub fn extend(&mut self, other: GenuineBeacons) {
        self.by_round.extend(other.by_round);
    }

    pub fn get(&self, round: u64) -> Option<&Beacon> {
        self.by_round.get(&round)
    }

    pub fn contains(&self, round: u64) -> bool {
        self.by_round.contains_key(&round)
    }
}
