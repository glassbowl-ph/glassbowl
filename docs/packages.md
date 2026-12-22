# Packages

The draw algorithm, `glassbowl-draw/v1`, has one Rust core (#66), which the server runs through the Python package and the command-line verifier natively. The audit page runs it as WebAssembly (#107). The TypeScript port is no longer used, and the pure-Python engine stays as the reference that generates the vectors; both go in #109. Every implementation must produce the same bytes for the same input.

Related: [Verification](verification.md) · [How a draw works](draws.md) · [Testing](testing.md) · [The algorithm spec](../spec/glassbowl-draw-v1.md)

| Package | Language | Used by |
|---|---|---|
| [`packages/glassbowl-draw`](../packages/glassbowl-draw/README.md) | Python over the Rust core (`glassbowl_draw`) | The server; `glassbowl-verify` (which pins the earlier, pure-Python version) |
| [`packages/glassbowl-draw-ts`](../packages/glassbowl-draw-ts/README.md) | TypeScript | Nothing since #107; kept passing the vectors until #109 |
| [`packages/glassbowl-verify`](../packages/glassbowl-verify/README.md) | Python (`glassbowl_verify`) | Anyone, from the command line, until #109 |
| `crates/glassbowl-core` | Rust | The server (through `crates/glassbowl-py`), the audit page (through `crates/glassbowl-wasm`), the native `glassbowl-verify` |
| `crates/glassbowl-py` | Rust (PyO3) | Built into `glassbowl-draw` as `glassbowl_draw._engine` |
| `crates/glassbowl-wasm` | Rust (WebAssembly) | The audit page's Verify button, built by `just wasm` |
| [`crates/glassbowl-verify`](../crates/glassbowl-verify/README.md) | Rust | Anyone, from the command line: downloads from GitHub Releases |

All of them, with the spec and the vectors, are open source under the Apache License 2.0, so anyone can reuse them to check draws or build another verifier. The rest of the repository (the server, the web app and the deployment) is public to read but not licensed for reuse. See the root [`LICENSE`](../LICENSE).

## glassbowl-draw (Python)

The engine the server uses: canonical JSON, the pool's Merkle root, commitments, seed derivation, the HMAC stream, unbiased sampling, full raffle replay and drand beacon verification. The public modules keep their Python names, types and errors, and check their arguments; the work runs in the Rust core, built in as `glassbowl_draw._engine` (`crates/glassbowl-py`, through maturin), which releases the GIL for replays, Merkle roots and the BLS check. Pure functions; the drand client is its only I/O.

The earlier pure-Python engine is kept, unchanged, in `glassbowl_draw._reference`: it generates `vectors/` and is the oracle for the differential test, `test_engine_parity.py` and `just measure-replay` until #109. It needs `rfc8785`, a dev dependency, so production never imports its encoder.

| Module | Holds |
|---|---|
| `canonical.py` | RFC 8785 canonical JSON, limited to strings, booleans and safe integers |
| `merkle.py` | Leaf hashes and the pool root (RFC 9162 style) |
| `seed.py`, `sampling.py` | Seed derivation from beacon and commitment (kept apart from sampling), the HMAC stream and unbiased sampling |
| `raffle.py` | The raffle state machine: commits, reveals, redraws, voids, and `replay_json` over an event log |
| `drand.py` | drand quicknet beacons: fetching from the relays and verifying the BLS signature |

`scripts/generate_vectors.py` writes `vectors/` from the reference (`just vectors`).

## glassbowl-draw-ts

A port of the Python reference for the browser, with the same structure, so the two read alike. No I/O: fetching beacons is left to the caller (`beaconUrl`, then `parseBeacon`).

- Libraries: `@noble/hashes` (SHA-256, HMAC), `@noble/curves` (BLS12-381 short signatures, for quicknet) and `canonicalize` (RFC 8785). 64-bit stream values are bigints.
- Parse event logs with `parseJson`, not `JSON.parse`: it keeps `1.0` or `1e2` from passing as integers, which the Python reference rejects. It needs `JSON.parse` source text access (Node 22+, Chrome 114+, Firefox 135+, Safari 18.4+) and throws where that's missing.

## glassbowl-core (Rust)

One core built three ways: a PyO3 extension for the server (`crates/glassbowl-py`), WebAssembly for the audit page (`crates/glassbowl-wasm`, #107) and a native `glassbowl-verify` (decision RD-23, #66). Its modules map one to one onto the Python ones, so the two read side by side. Pure functions only: fetching beacons from drand's relays stays with each host.

| Module | Holds |
|---|---|
| `canonical.rs` | RFC 8785 canonical JSON over `CanonicalValue`, limited to strings, booleans and safe integers |
| `merkle.rs` | Leaf hashes and the pool root (RFC 9162 style) |
| `seed.rs`, `sampling.rs` | Seed derivation (kept apart from sampling), the HMAC stream and unbiased sampling |
| `raffle/` | Events and their strict JSON form, batches and commitments, and `replay_json` over an event log |
| `drand.rs` | Verifying a quicknet beacon against the pinned key, and reading a relay's answer (no fetching) |
| `verify/` | The bundle verifier (`glassbowl_verify`'s `verify.py` and `shape.py`): `prepare`, then the host fetches the rounds it lists into `GenuineBeacons`, then `finish`. Findings are verdict codes ([Verification](verification.md#verdict-codes)) |

- Libraries: `sha2` and `hmac`, arkworks (`ark-bls12-381`) for the pairing check, and `serde_json` only at the JSON boundary, never for canonical bytes. `serde_json` runs with `arbitrary_precision`, so a number keeps its digits as written: `-0` is the integer 0, while `1.0` and `1e2` are not integers, as in the Python reference. Cargo turns that feature on for every crate that links the core, so the hosts that will (#106–#108) must not rely on serde_json's default number handling.
- Tests: `tests/vectors.rs` (every file in `vectors/`), `tests/drand.rs` (genuine and tampered rounds, relay answers), `tests/bundles.rs` (every case in `vectors/bundles/`, with each failing case's code), and `tests/differential.rs`, which replays 1,000 random raffles written by `packages/glassbowl-draw/scripts/generate_differential.py` and must match the Python reference byte for byte (`just differential`, a fresh seed each run).

## glassbowl-wasm

The core's bundle verifier for the audit page's Verify button (`crates/glassbowl-wasm`, through wasm-bindgen). `just wasm` builds it with wasm-pack into `web/src/audit/wasm/`, which is gitignored; `just check-web` and `just web` build it first, and so does CI's web job. It exports `prepare(bundle, eventId, onProgress)`, whose `Check` lists the drand rounds to fetch (`beacon_rounds`), and a `Beacons` store that keeps a relay's answer only if it's drand's genuine beacon. The page fetches the rounds (`web/src/audit/beacons.ts`, with the native verifier's rules), then calls `finish`, which returns the core's verdict as JSON; the page words its codes (`words.ts`).

- Built for size and speed with `[profile.wasm]` (root `Cargo.toml`: `opt-level = "s"`, LTO, one codegen unit, `panic = "abort"`), then wasm-opt `-Oz` with the features Rust 1.98 emits by default (bulk memory, sign extension, and so on; Safari 15 and every current browser have them).
- The site's CSP allows `'wasm-unsafe-eval'` for it, and nothing else beyond `'self'`.

## glassbowl-verify

Checks an event from its audit bundle and drand alone, with the same checks and verdict as the audit page's Verify button. It comes two ways, with the same arguments, words and exit codes: a native program built from the Rust core, downloaded from [GitHub Releases](https://github.com/glassbowl-ph/glassbowl/releases/latest), and the Python package, installed with `pipx` until #109.

```sh
glassbowl-verify bundle.json                 # exit 0: checks out; 1: doesn't (says what and where); 2: couldn't finish
glassbowl-verify bundle.json --event <uuid>  # it must be this event's
glassbowl-verify bundle.json --offline       # check the bundle's own beacon signatures instead of asking drand
glassbowl-verify bundle.json --json          # the verdict as JSON
```

The native one (`crates/glassbowl-verify`) leaves judging to `glassbowl_core::verify` and holds what's left of the CLI:

| Module | Holds |
|---|---|
| `args.rs` | The command line, read as the Python CLI's argparse reads it |
| `words.rs`, `report.rs`, `safe.rs` | Each verdict code in the Python CLI's words, the text and `--json` verdicts, and terminal-safe text |
| `relays.rs`, `beacons.rs` | Fetching beacons from drand's relays (rustls with ring, 5 s and 64 KiB per answer), four rounds at a time |

`tests/python-cli.json` records what the Python CLI prints for a set of runs (written by `packages/glassbowl-verify/scripts/generate_cli_parity.py`, `just cli-parity`), and `tests/parity.rs` holds the native one to it byte for byte. `just check-cli-parity`, part of `check-rust`, fails if the Python output drifts. Releases are built by [dist](https://github.com/axodotdev/cargo-dist) (`dist-workspace.toml`, `.github/workflows/glassbowl-verify-release.yml`) when a `glassbowl-verify-v*` tag is pushed: archives for Linux (x86_64, ARM64), macOS (Intel, Apple silicon) and Windows (x86_64), with SHA-256 checksums.

The Python one:

| Module | Holds |
|---|---|
| `verify.py` | The checks, in phases: chain, list, draw events, replay, beacons |
| `shape.py` | The shape every verifier holds a bundle to (the web verifier applies the same rules) |
| `relays.py` | Fetching beacons from drand's relays |
| `cli.py` | The command line and its text and JSON output |

It installs `glassbowl-draw` from this repository at the commit its `pyproject.toml` pins, so a change to the engine reaches it only when the pin moves.

## Spec and vectors

- [`spec/glassbowl-draw-v1.md`](../spec/glassbowl-draw-v1.md) is the algorithm's specification, precise enough for a third party to write a verifier. It's a contract, not a design note: keep it in step with the code.
- [`vectors/`](../vectors/README.md) holds the JSON test vectors every implementation must reproduce byte for byte, each with a JSON Schema in `vectors/schema/`. Section 11 of the spec lists what each file covers. `vectors/bundles/` holds real and tampered audit bundles that both verifiers must judge the same way.

The rules that keep a published draw reproducible forever are in [Verification](verification.md#the-algorithm-contract).
