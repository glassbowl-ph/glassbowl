# Verification

Anyone can check an event's draws without trusting the organiser or Glassbowl: on the audit page (the **Verify** button), with the `glassbowl-verify` command-line tool, or with their own implementation of the spec. This page covers what's checked and what's published to make that possible.

Related: [How a draw works](draws.md) · [Live updates](live-updates.md) · [Packages](../code/packages.md) · [The algorithm spec](../../spec/glassbowl-draw-v1.md)

## What a verifier checks

Both verifiers run the same checks and give the same verdict:

1. **The audit log:** its hash chain is intact, up to the record the bundle claims.
2. **The entry list:** it's the one locked in before the first draw (each entry's fingerprint, and the list's root).
3. **The draw events:** they're the ones in the audit log.
4. **The replay:** running them again with the draw engine gives every published commitment, batch number, status, winner and redraw, and each batch was committed before its random number existed.
5. **The random numbers:** each is drand's own, fetched from drand's relays and checked against drand's public key. The bundle's signed copies are checked too, and used instead of the relays when none answers.

Of the audit log's records, only `entries.frozen` and the `draw.*` records feed these checks. Every other type (`event.created`, `entries.private_deleted` and any added later) is checked only for its shape (`seq`, `type`, a UTC `at`, an object `payload`, `prevHash`, `hash`) and in the hash chain, so a well-formed record of a new type never fails a check.

A bundle alone can't show that the log wasn't rewritten as a whole, or cut short, after the event: both would still check out. So the verdict shows the last record's hash, to compare with a copy taken earlier: from an earlier check or an earlier bundle. The projector's "Locked in" code is a different value: the batch's commitment, with its first and last four characters, which matches that batch's row on the public record. A commitment fixes its batch (the pool's root and size, the batch's settings and its drand round) and, through `prevCommitmentHash`, every commitment before it, voided ones included ([spec §5](../../spec/glassbowl-draw-v1.md#5-commitments)). So a match shows that the batch, and the record up to it, weren't changed after it was locked in. It covers nothing logged after it: that batch's redraws or void, later batches, or a log cut short. For those, there's Verify, the full check, and the last record's hash.

## The audit log

Every change to an event is appended to its audit chain (`audit_events`) in the same transaction as the change: `hash = SHA-256(prevHash ‖ JCS(record))`. Appends to one event are serialised by locking the event row. `GET /events/{id}/audit/head` gives the latest `seq` and hash. Payloads hold account IDs, never emails, because the log is permanent and becomes public.

The log can't be changed in place, for two reasons:

- A trigger rejects `UPDATE`, `DELETE` and `TRUNCATE` on `audit_events` for every user. That stops accidents, not the owner or a superuser, who can disable it; so the app never connects as the owner.
- The app connects as a login in the `glassbowl_app` role, which has only `SELECT` and `INSERT` on it. Migrations run as the schema owner (`GB_DATABASE_MIGRATION_URL`).

What neither guard can stop, a cut-off tail or a rewritten chain, `verify_chain(..., published=head)` catches against a head shown earlier.

## The audit bundle

`GET /public/events/{id}/bundle` (no account) redirects (`307`, `no-cache`) to the newest bundle, `GET /public/events/{id}/bundles/{upto}`: one JSON file (`glassbowl-bundle/v1`) with everything needed to verify the event offline, up to audit record `upto`.

| Field | Holds |
|---|---|
| `entries` | The frozen list as the pool commits to it: each entry's `id`, `privateHash` and Merkle `leafHash`, with `poolRoot` (`null` before the freeze). Never private column values or labels. |
| `draws` | The draw engine's events. `glassbowl_draw.raffle.replay_json(raffleId, entries, draws)` gives `batches`. |
| `batches` | Each batch's commitment and hash, beacon (round, randomness, drand's signature), winners, redraws and void reason. |
| `audit` | The hash-chained audit records, which `verify_chain` checks back to the event's published head. |

A bundle is a pure function of the append-only log, so it never changes and is served `immutable` for Cloudflare to keep. The newest stops just before the first draw record that isn't public yet (a reveal held back in a round with live view off, until the round ends or the event closes), because the chain and the draw log must be contiguous to verify and replay.

Building one replays every batch over the frozen list, and anyone can ask for any `upto`. So the list's JSON is rendered once per event, replayed batches are kept per draw prefix, only one bundle is built at a time, and the newest `upto` is held for a second. A Cloudflare rate-limiting rule on `/public/*/bundles/*` is the backstop.

### What the bundle makes public

Beyond the live views:

- **Rounds with live view off:** the bundle carries the ordered frozen list next to each commitment, so a held batch's winners can be computed once its beacon is out (see the publishing rule in [Live updates](live-updates.md)). Live view off keeps results off the projector; it doesn't make them secret.
- **Guessable private columns:** `privateHash` is an unsalted hash of an entry's private columns. Anyone who guesses an entry's exact values (a pasted list holds only a name) can confirm the guess. Salting it would be a new algorithm version.

## The verifiers

- **Audit page** (`web/`): the Verify button checks the event in the browser with the Rust core, compiled to WebAssembly (`crates/glassbowl-wasm`), fetching beacons from drand's relays directly. It words the core's codes as the page always has, and adds one check of its own: the results the page shows must be the record's (`PAGE_RESULTS_MISMATCH`). Phones can verify each batch on the day, as soon as it's published.
- **`glassbowl-verify`** ([`crates/glassbowl-verify`](../../crates/glassbowl-verify/README.md)): the same checks on your own machine, from a downloaded bundle. Download the program for your computer from the [latest release](https://github.com/glassbowl-ph/glassbowl/releases/latest); it's built from the Rust core, with nothing else to install. Exit code `0` when the draws check out, `1` when something doesn't match, `2` when the check couldn't finish.
- **Your own:** [`spec/glassbowl-draw-v1.md`](../../spec/glassbowl-draw-v1.md) is precise enough to write one, and [`vectors/`](../../vectors/README.md) holds the test vectors every implementation must reproduce byte for byte.

Both verifiers run the Rust core's verifier (`crates/glassbowl-core/src/verify/`), and `vectors/bundles/` holds a real event drawn against drand quicknet and tampered copies of it, each with the verdict it must get; the core runs every case.

### Verdict codes

The Rust core's verifier returns each finding as a code with the data needed to word it, so every surface judges a bundle the same way and words it its own way. It checks in the order below and stops at the first finding. Codes marked *batch* also carry the batch's index in the bundle (`at`), its `round` and `batch` number, and the `beaconRound` it was locked in to. "Inconclusive" (the check couldn't finish for a reason that says nothing about the draws, such as a file that can't be read or an error on the device) is never a code: the host decides it.

| Code | What it means | Data |
|---|---|---|
| `NOT_A_BUNDLE` | Not JSON (including text JSON can't carry, such as lone surrogates or `NaN`, and JSON nested more than 128 levels deep), or not a JSON object | `reason` |
| `UNKNOWN_FORMAT` | `format` isn't `glassbowl-bundle/v1`, or `algorithm` isn't `glassbowl-draw/v1` | `format` |
| `MALFORMED` | A field the checks read is missing or of the wrong type: integers are never booleans or fractions, times are UTC (`YYYY-MM-DDTHH:MM:SS[.ffffff]Z`) and real dates | |
| `WRONG_EVENT` | The bundle is for another event than the one named | `named`, `event`, `raffleId` |
| `EVENT_MISMATCH` | The draws (`raffleId`) are for another event than the audit log (`event`) | `event`, `raffleId` |
| `AUDIT_RECORD_MISSING` | The log skips a record | `position`, `seq` |
| `AUDIT_LINK_BROKEN` | A record doesn't link to the one before it | `position` |
| `AUDIT_VALUE_INVALID` | A record holds values canonical JSON refuses (a fraction, a `null`) | `position`, `type` |
| `AUDIT_RECORD_ALTERED` | A record's hash doesn't match what it says | `position`, `type`, `expected`, `actual` |
| `AUDIT_UPTO_MISMATCH` | The log doesn't end at the record `upto` names | `upto`, `last` |
| `ENTRIES_FROZEN_TWICE` | The entry list is locked in more than once | |
| `ENTRIES_MISSING` | There were draws but the bundle has no locked-in entry list | |
| `ENTRIES_FROZEN_AFTER_DRAW` | The entry list was locked in after the first draw | |
| `ENTRIES_NOT_AS_FROZEN` | The entry count or pool root isn't the one the log locked in | |
| `ENTRY_INVALID` | An entry's private hash isn't 64 lowercase hex characters | `entryId` |
| `ENTRY_ALTERED` | An entry doesn't match its leaf hash | `entryId`, `expected`, `actual` |
| `POOL_ROOT_MISMATCH` | The entries don't make the pool root locked in before the draws | `expected`, `actual` |
| `DRAW_LOG_LENGTH` | The draw log and the audit log list a different number of draws | `audit`, `draws` |
| `DRAW_LOG_ALTERED` | A draw in the draw log isn't the one in its audit record | `draw`, `seq` |
| `DRAW_RULES_BROKEN` | An audit record breaks a draw rule; `rule` is the algorithm's error code (spec §9) | `seq`, `rule` |
| `REPLAY_FAILED` | The draws can't be replayed at all (the entry list can't be set up) | `message` |
| `BATCH_COUNT_MISMATCH` | The bundle publishes a different number of batches than the draws make | `published`, `replayed` |
| `COMMITMENT_MISMATCH` | *batch:* the published commitment isn't the replayed one | |
| `COMMIT_NOT_LOGGED` | *batch:* the audit log locked in something else | |
| `COMMITTED_LATE` | *batch:* locked in after its drand round was out | |
| `BATCH_NUMBER_MISMATCH` | *batch:* the batch's own `round` or `batch` isn't the replayed batch's at its position (the commitment holds its own copy, so relabelling a batch leaves it intact) | `publishedRound`, `publishedBatch` |
| `STATUS_MISMATCH` | *batch:* the published status isn't the replayed one | `published`, `replayed` |
| `WINNERS_MISMATCH` | *batch:* the published winners aren't the replayed ones; `position` (from 1) is the first that differs | `position`, `published`, `replayed` |
| `REDRAWS_MISMATCH` | *batch:* its redraws or void aren't the ones in the audit log | |
| `REVEALED_EARLY` | *batch:* revealed more than 5 seconds before its drand round | |
| `BEACON_COPY_WRONG_ROUND` | *batch:* the bundle's copy of drand's beacon is for another round | `copyRound` |
| `BEACON_SIGNATURE_NOT_DRANDS` | *batch:* the bundle's copy of the signature isn't the one drand's relays serve | |
| `BEACON_UNCONFIRMED` | *batch:* no relay served the round and the bundle's copy isn't signed by drand | |
| `RANDOMNESS_MISMATCH` | *batch:* the random number used, or the bundle's copy of it, isn't drand's | `used`, `drand` |

The verifier needs no network. It checks in two steps: everything up to the batches, which lists the drand rounds to fetch, then the batches. In between, the host asks drand's relays for those rounds (in its own order, stopping when drand is out of reach) and passes each relay's raw answer in. The verifier believes an answer only if its signature verifies, so a relay can withhold a beacon but never forge one. A round no relay serves is checked against the bundle's signed copy instead, and the verdict says where each random number was confirmed: `drand`, `bundle`, `mixed` or `none`.

Both Glassbowl verifiers fetch by the same rule, chosen for slow connections: up to 8 rounds at a time, the next starting as soon as one is done; each round asks one relay, taking the four in turn, and asks the next only if that one fails, answers with something that isn't drand's beacon, or hasn't answered within half a second. So a check makes about one request per round while drand is healthy, and a relay that's down or slow costs half a second, not the round. Once a round has failed on every relay, drand is taken to be out of reach: no new rounds are asked for, and the rest are checked against the bundle's signed copies.

`vectors/bundles/cases.json` gives each failing case its code. The Rust core asserts it, and so does the audit page, which runs the core. The core reads JSON strictly: `NaN`, lone surrogates and very deep nesting make a file `NOT_A_BUNDLE`, and `glassbowl-verify` says it isn't a bundle (exit `1`).

## The algorithm contract

`glassbowl-draw/v1` must give the same winners for the same input forever, so:

- **Never change v1 behaviour.** Any change to output bytes for the same input is a new algorithm version, not a fix.
- **The Rust core is the only implementation.** A behaviour change lands with updated vectors, and the core passes them.
- **Determinism only.** No clocks, no system randomness, no floats, no dict-order or locale dependence in anything hashed or sampled.
- **Canonical JSON is RFC 8785 (JCS)**, values limited to strings, booleans and integers with |x| < 2^53. The encoder rejects anything else.
- Seed derivation stays in its own function, separate from sampling (so another seed source could be added later without touching sampling).
