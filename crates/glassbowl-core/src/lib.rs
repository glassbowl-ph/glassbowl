//! Verifiable raffle draws against the drand beacon (algorithm `glassbowl-draw/v1`), in Rust.
//!
//! The only implementation of v1: the server runs it through `glassbowl-py`, the audit page through
//! `glassbowl-wasm`, and `glassbowl-verify` natively. Everything here is a pure function of its
//! inputs: no clocks, no system randomness, no floats and no hash-map ordering in anything that is
//! hashed or sampled. Fetching beacons from drand's relays stays with each host.
//! `spec/glassbowl-draw-v1.md` and `vectors/` are the contract.

pub mod canonical;
pub mod drand;
pub mod hex;
pub mod merkle;
pub mod raffle;
pub mod sampling;
pub mod seed;
pub mod verify;

/// The algorithm's name, mixed into every seed.
pub const ALGORITHM: &str = "glassbowl-draw/v1";
