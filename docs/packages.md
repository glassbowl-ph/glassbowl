# Packages

The draw algorithm, `glassbowl-draw/v1`, is implemented twice, Python and TypeScript, and both must produce the same bytes for the same input. A third package, the command-line verifier, checks a published event with the Python one.

Related: [Verification](verification.md) · [How a draw works](draws.md) · [Testing](testing.md) · [The algorithm spec](../spec/glassbowl-draw-v1.md)

| Package | Language | Used by |
|---|---|---|
| [`packages/glassbowl-draw`](../packages/glassbowl-draw/README.md) | Python (`glassbowl_draw`) | The server; `glassbowl-verify` |
| [`packages/glassbowl-draw-ts`](../packages/glassbowl-draw-ts/README.md) | TypeScript | The web app's audit page (Verify) |
| [`packages/glassbowl-verify`](../packages/glassbowl-verify/README.md) | Python (`glassbowl_verify`) | Anyone, from the command line |

All three, with the spec and the vectors, are open source under the Apache License 2.0, so anyone can reuse them to check draws or build another verifier. The rest of the repository (the server, the web app and the deployment) is public to read but not licensed for reuse. See the root [`LICENSE`](../LICENSE).

## glassbowl-draw (Python)

The reference implementation: canonical JSON, the pool's Merkle root, commitments, seed derivation, the HMAC stream, unbiased sampling, full raffle replay and drand beacon verification. Pure functions; the drand client is its only I/O.

| Module | Holds |
|---|---|
| `canonical.py` | RFC 8785 canonical JSON, limited to strings, booleans and safe integers |
| `merkle.py` | Leaf hashes and the pool root (RFC 9162 style) |
| `seed.py`, `sampling.py` | Seed derivation from beacon and commitment (kept apart from sampling), the HMAC stream and unbiased sampling |
| `raffle.py` | The raffle state machine: commits, reveals, redraws, voids, and `replay_json` over an event log |
| `drand.py` | drand quicknet beacons: fetching from the relays and verifying the BLS signature |

`scripts/generate_vectors.py` writes `vectors/` (`just vectors`).

## glassbowl-draw-ts

A port of the Python reference for the browser, with the same structure, so the two read alike. No I/O: fetching beacons is left to the caller (`beaconUrl`, then `parseBeacon`).

- Libraries: `@noble/hashes` (SHA-256, HMAC), `@noble/curves` (BLS12-381 short signatures, for quicknet) and `canonicalize` (RFC 8785). 64-bit stream values are bigints.
- Parse event logs with `parseJson`, not `JSON.parse`: it keeps `1.0` or `1e2` from passing as integers, which the Python reference rejects. It needs `JSON.parse` source text access (Node 22+, Chrome 114+, Firefox 135+, Safari 18.4+) and throws where that's missing.

## glassbowl-verify

Checks an event from its audit bundle and drand alone, with the same checks and verdict as the audit page's Verify button.

```sh
pipx install "git+https://github.com/glassbowl-ph/glassbowl.git#subdirectory=packages/glassbowl-verify"
glassbowl-verify bundle.json                 # exit 0: checks out; 1: doesn't (says what and where); 2: couldn't finish
glassbowl-verify bundle.json --event <uuid>  # it must be this event's
glassbowl-verify bundle.json --offline       # check the bundle's own beacon signatures instead of asking drand
glassbowl-verify bundle.json --json          # the verdict as JSON
```

| Module | Holds |
|---|---|
| `verify.py` | The checks, in phases: chain, list, draw events, replay, beacons |
| `shape.py` | The shape every verifier holds a bundle to (the web verifier applies the same rules) |
| `relays.py` | Fetching beacons from drand's relays |
| `cli.py` | The command line and its text and JSON output |

It installs `glassbowl-draw` from this repository at the commit its `pyproject.toml` pins, so a change to the engine reaches it only when the pin moves.

## Spec and vectors

- [`spec/glassbowl-draw-v1.md`](../spec/glassbowl-draw-v1.md) is the algorithm's specification, precise enough for a third party to write a verifier. It's a contract, not a design note: keep it in step with the code.
- [`vectors/`](../vectors/README.md) holds the JSON test vectors both implementations must reproduce byte for byte, each with a JSON Schema in `vectors/schema/`. Section 11 of the spec lists what each file covers. `vectors/bundles/` holds real and tampered audit bundles that both verifiers must judge the same way.

The rules that keep a published draw reproducible forever are in [Verification](verification.md#the-algorithm-contract).
