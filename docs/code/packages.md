# Packages

The draw algorithm, `glassbowl-draw/v1`, has one implementation, the Rust core (#66): the server runs it through the Python package, the audit page as WebAssembly and the command-line verifier natively. The earlier Python and TypeScript engines and the Python verifier were retired in #109. A third-party verifier must produce the same bytes for the same input, which `vectors/` checks.

Related: [Verification](../product/verification.md) · [How a draw works](../product/draws.md) · [Testing](testing.md) · [The algorithm spec](../../spec/glassbowl-draw-v1.md)

| Package | Language | Used by |
|---|---|---|
| [`packages/glassbowl-draw`](../../packages/glassbowl-draw/README.md) | Python over the Rust core (`glassbowl_draw`) | The server; its scripts generate `vectors/` |
| `crates/glassbowl-core` | Rust | The server (through `crates/glassbowl-py`), the audit page (through `crates/glassbowl-wasm`), the native `glassbowl-verify` |
| `crates/glassbowl-py` | Rust (PyO3) | Built into `glassbowl-draw` as `glassbowl_draw._engine` |
| `crates/glassbowl-wasm` | Rust (WebAssembly) | The audit page's Verify button, built by `just wasm` |
| [`crates/glassbowl-verify`](../../crates/glassbowl-verify/README.md) | Rust | Anyone, from the command line: downloads from GitHub Releases |

All of them, with the spec and the vectors, are open source under the Apache License 2.0, so anyone can reuse them to check draws or build another verifier. The rest of the repository (the server, the web app and the deployment) is public to read but not licensed for reuse. See the root [`LICENSE`](../../LICENSE).

## glassbowl-draw (Python)

The engine the server uses: canonical JSON, the pool's Merkle root, commitments, seed derivation, the HMAC stream, unbiased sampling, full raffle replay and drand beacon verification. The public modules keep their Python names, types and errors, and check their arguments; the work runs in the Rust core, built in as `glassbowl_draw._engine` (`crates/glassbowl-py`, through maturin), which releases the GIL for replays, Merkle roots and the BLS check. Pure functions; the drand client is its only I/O.

| Module | Holds |
|---|---|
| `canonical.py` | RFC 8785 canonical JSON, limited to strings, booleans and safe integers |
| `merkle.py` | Leaf hashes and the pool root (RFC 9162 style) |
| `seed.py`, `sampling.py` | Seed derivation from beacon and commitment (kept apart from sampling), the HMAC stream and unbiased sampling |
| `raffle.py` | The raffle state machine: commits, reveals, redraws, voids, and `replay_json` over an event log |
| `drand.py` | drand quicknet beacons: fetching from the relays and verifying the BLS signature |

`scripts/generate_vectors.py` and `scripts/generate_bundle_cases.py` write `vectors/` through these modules, so on the core (`just vectors`); `just check-vectors` fails if that changes a byte.

## glassbowl-core (Rust)

One core built three ways: a PyO3 extension for the server (`crates/glassbowl-py`), WebAssembly for the audit page (`crates/glassbowl-wasm`, #107) and a native `glassbowl-verify` (decision RD-23, #66). The Python package's modules map one to one onto its own. Pure functions only: fetching beacons from drand's relays stays with each host.

| Module | Holds |
|---|---|
| `canonical.rs` | RFC 8785 canonical JSON over `CanonicalValue`, limited to strings, booleans and safe integers |
| `merkle.rs` | Leaf hashes and the pool root (RFC 9162 style) |
| `seed.rs`, `sampling.rs` | Seed derivation (kept apart from sampling), the HMAC stream and unbiased sampling |
| `raffle/` | Events and their strict JSON form, batches and commitments, and `replay_json` over an event log |
| `drand.rs` | Verifying a quicknet beacon against the pinned key, and reading a relay's answer (no fetching) |
| `verify/` | The bundle verifier: `prepare`, then the host fetches the rounds it lists into `GenuineBeacons`, then `finish`. Findings are verdict codes ([Verification](../product/verification.md#verdict-codes)) |

- Libraries: `sha2` and `hmac`, arkworks (`ark-bls12-381`) for the pairing check, and `serde_json` only at the JSON boundary, never for canonical bytes. `serde_json` runs with `arbitrary_precision`, so a number keeps its digits as written: `-0` is the integer 0, while `1.0` and `1e2` are not integers, as v1 requires. Cargo turns that feature on for every crate that links the core, so its hosts must not rely on serde_json's default number handling.
- Tests: `tests/vectors.rs` (every file in `vectors/`), `tests/drand.rs` (genuine and tampered rounds, relay answers) and `tests/bundles.rs` (every case in `vectors/bundles/`, with each failing case's code).

## glassbowl-wasm

The core's bundle verifier for the audit page's Verify button (`crates/glassbowl-wasm`, through wasm-bindgen). `just wasm` builds it with wasm-pack into `web/src/audit/wasm/`, which is gitignored; `just check-web` and `just web` build it first, and so does CI's web job. It exports `prepare(bundle, eventId, onProgress)`, whose `Check` lists the drand rounds to fetch (`beacon_rounds`), and a `Beacons` store that keeps a relay's answer only if it's drand's genuine beacon. The page fetches the rounds (`web/src/audit/beacons.ts`, with the native verifier's rules), then calls `finish`, which returns the core's verdict as JSON; the page words its codes (`words.ts`).

- Built for size and speed with `[profile.wasm]` (root `Cargo.toml`: `opt-level = "s"`, LTO, one codegen unit, `panic = "abort"`), then wasm-opt `-Oz` with the features Rust 1.98 emits by default (bulk memory, sign extension, and so on; Safari 15 and every current browser have them).
- The site's CSP allows `'wasm-unsafe-eval'` for it, and nothing else beyond `'self'`.

## glassbowl-verify

Checks an event from its audit bundle and drand alone, with the same checks and verdict as the audit page's Verify button. A native program built from the Rust core, downloaded from [GitHub Releases](https://github.com/glassbowl-ph/glassbowl/releases/latest). It replaced a Python package (#108, #109) with the same arguments, words and exit codes.

```sh
glassbowl-verify bundle.json                 # exit 0: checks out; 1: doesn't (says what and where); 2: couldn't finish
glassbowl-verify bundle.json --event <uuid>  # it must be this event's
glassbowl-verify bundle.json --offline       # check the bundle's own beacon signatures instead of asking drand
glassbowl-verify bundle.json --json          # the verdict as JSON
```

`crates/glassbowl-verify` leaves judging to `glassbowl_core::verify` and holds what's left of the CLI:

| Module | Holds |
|---|---|
| `args.rs` | The command line, read as the retired Python CLI's argparse read it |
| `words.rs`, `report.rs`, `safe.rs` | Each verdict code in the retired Python CLI's words, the text and `--json` verdicts, and terminal-safe text |
| `relays.rs`, `beacons.rs` | Fetching beacons from drand's relays (rustls with ring, 5 s and 64 KiB per answer), by the audit page's rule: 8 rounds at a time, one relay each in turn |

`tests/python-cli.json` records what the retired Python CLI printed for a set of runs, frozen, and `tests/parity.rs` holds the native one to it byte for byte (part of `check-rust`). Releases are built by [dist](https://github.com/axodotdev/cargo-dist) (`dist-workspace.toml`, `.github/workflows/glassbowl-verify-release.yml`) when a `glassbowl-verify-v*` tag is pushed: archives for Linux (x86_64, ARM64), macOS (Intel, Apple silicon) and Windows (x86_64), with SHA-256 checksums.

## Spec and vectors

- [`spec/glassbowl-draw-v1.md`](../../spec/glassbowl-draw-v1.md) is the algorithm's specification, precise enough for a third party to write a verifier. It's a contract, not a design note: keep it in step with the code.
- [`vectors/`](../../vectors/README.md) holds the JSON test vectors every implementation must reproduce byte for byte, each with a JSON Schema in `vectors/schema/`. Section 11 of the spec lists what each file covers. `vectors/bundles/` holds real and tampered audit bundles with the verdict code each must get.

The rules that keep a published draw reproducible forever are in [Verification](../product/verification.md#the-algorithm-contract).
