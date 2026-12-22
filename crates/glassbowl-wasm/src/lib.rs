//! The core's bundle verifier for the browser: the audit page's Verify button. A thin layer over
//! [`glassbowl_core::verify`]'s two steps, with the host (JavaScript) fetching drand's beacons in
//! between:
//!
//! 1. [`prepare`] checks the bundle up to its batches;
//! 2. the host fetches [`Check::beacon_rounds`] from drand's relays into a [`Beacons`];
//! 3. [`Check::finish`] checks every batch and returns the verdict as JSON
//!    ([`Verdict::to_json`]), which the page words itself.
//!
//! Bytes, rounds and the progress callback cross as typed values; only the verdict crosses as a
//! JSON string. Every finding is in the verdict, so nothing here returns an error.

use glassbowl_core::verify::{self, GenuineBeacons, Prepared, Progress, Verdict};
use wasm_bindgen::prelude::*;

/// drand beacons confirmed genuine, kept by the page between checks so a second check fetches
/// only rounds it doesn't hold yet.
#[wasm_bindgen]
#[derive(Default)]
pub struct Beacons(GenuineBeacons);

#[wasm_bindgen]
impl Beacons {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Beacons {
        Beacons(GenuineBeacons::new())
    }

    /// Keep a relay's answer for `round` if it's a genuine beacon for that round. False means
    /// it isn't (malformed, another round, a bad signature): ask the next relay.
    pub fn accept(&mut self, round: u64, answer: &[u8]) -> bool {
        self.0.accept_relay_answer(round, answer).is_ok()
    }

    /// Whether a genuine beacon for `round` is already held.
    pub fn has(&self, round: u64) -> bool {
        self.0.contains(round)
    }
}

enum Stage {
    Prepared(Prepared),
    Done(Box<Verdict>),
}

/// A bundle checked up to its batches ([`prepare`]), or already judged.
#[wasm_bindgen]
pub struct Check(Stage);

/// Check `bundle` (its JSON, UTF-8) up to its batches, as the record of `event_id`.
/// `on_progress(step, done, total)` is called as it goes (see [`progress_args`]).
#[wasm_bindgen]
pub fn prepare(bundle: &[u8], event_id: &str, on_progress: &js_sys::Function) -> Check {
    match verify::prepare(bundle, Some(event_id), &mut reporter(on_progress)) {
        Ok(prepared) => Check(Stage::Prepared(prepared)),
        Err(verdict) => Check(Stage::Done(verdict)),
    }
}

#[wasm_bindgen]
impl Check {
    /// False when the verdict is already final (a problem before the batches): call
    /// [`Check::finish`] without fetching anything.
    #[wasm_bindgen(getter)]
    pub fn prepared(&self) -> bool {
        matches!(self.0, Stage::Prepared(_))
    }

    /// The drand rounds to fetch, each once, in order (a `BigUint64Array`).
    pub fn beacon_rounds(&self) -> Vec<u64> {
        match &self.0 {
            Stage::Prepared(prepared) => prepared.beacon_rounds(),
            Stage::Done(_) => Vec::new(),
        }
    }

    /// Check every batch against `beacons` and return the verdict as JSON.
    pub fn finish(self, beacons: &Beacons, on_progress: &js_sys::Function) -> String {
        let verdict = match self.0 {
            Stage::Prepared(prepared) => prepared.finish(&beacons.0, &mut reporter(on_progress)),
            Stage::Done(verdict) => *verdict,
        };
        verdict.to_json().to_string()
    }
}

/// The arguments `on_progress` gets for a step: `("audit", 0, 0)`, `("entries", 0, 0)`, or
/// `("batches", done, total)`.
pub fn progress_args(progress: Progress) -> (&'static str, u32, u32) {
    let count = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
    match progress {
        Progress::Audit => ("audit", 0, 0),
        Progress::Entries => ("entries", 0, 0),
        Progress::Batches { done, total } => ("batches", count(done), count(total)),
    }
}

fn reporter(on_progress: &js_sys::Function) -> impl FnMut(Progress) + '_ {
    move |progress| {
        let (step, done, total) = progress_args(progress);
        // A throwing callback mustn't stop the check: its result is ignored.
        let _ = on_progress.call3(
            &JsValue::NULL,
            &JsValue::from_str(step),
            &JsValue::from(done),
            &JsValue::from(total),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_steps_become_the_callbacks_arguments() {
        assert_eq!(progress_args(Progress::Audit), ("audit", 0, 0));
        assert_eq!(progress_args(Progress::Entries), ("entries", 0, 0));
        assert_eq!(
            progress_args(Progress::Batches { done: 3, total: 7 }),
            ("batches", 3, 7)
        );
    }

    #[test]
    fn a_relay_answer_that_isnt_a_beacon_is_refused() {
        let mut beacons = Beacons::new();
        assert!(!beacons.accept(34_874_710, b"not json"));
        assert!(!beacons.has(34_874_710));
    }
}
