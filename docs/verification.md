# Verification

Anyone can check an event's draws without trusting the organiser or Glassbowl: on the audit page (the **Verify** button), with the `glassbowl-verify` command-line tool, or with their own implementation of the spec. This page covers what's checked and what's published to make that possible.

Related: [How a draw works](draws.md) · [Live updates](live-updates.md) · [Packages](packages.md) · [The algorithm spec](../spec/glassbowl-draw-v1.md)

## What a verifier checks

Both verifiers run the same checks and give the same verdict:

1. **The audit log:** its hash chain is intact, up to the record the bundle claims.
2. **The entry list:** it's the one locked in before the first draw (each entry's fingerprint, and the list's root).
3. **The draw events:** they're the ones in the audit log.
4. **The replay:** running them again with the draw engine gives every published commitment, status, winner and redraw, and each batch was committed before its random number existed.
5. **The random numbers:** each is drand's own, fetched from drand's relays and checked against drand's public key. The bundle's signed copies are checked too, and used instead of the relays when none answers.

A bundle alone can't show that the log wasn't rewritten as a whole, or cut short, after the event: both would still check out. So the verdict shows the last record's fingerprint, to compare with one shown at the event: on the presenter window, the audit page or an earlier bundle.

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

A bundle is a pure function of the append-only log, so it never changes and is served `immutable` for Cloudflare to keep. The newest stops just before the first draw record that isn't public yet (a reveal held back in a round with live view off), because the chain and the draw log must be contiguous to verify and replay.

Building one replays every batch over the frozen list, and anyone can ask for any `upto`. So the list's JSON is rendered once per event, replayed batches are kept per draw prefix, only one bundle is built at a time, and the newest `upto` is held for a second. A Cloudflare rate-limiting rule on `/public/*/bundles/*` is the backstop.

### What the bundle makes public

Beyond the live views:

- **Rounds with live view off:** the bundle carries the ordered frozen list next to each commitment, so a held batch's winners can be computed once its beacon is out (see the publishing rule in [Live updates](live-updates.md)). Live view off keeps results off the projector; it doesn't make them secret.
- **Guessable private columns:** `privateHash` is an unsalted hash of an entry's private columns. Anyone who guesses an entry's exact values (a pasted list holds only a name) can confirm the guess. Salting it would be a new algorithm version.

## The verifiers

- **Audit page** (`web/`): the Verify button replays the event in the browser with the TypeScript draw engine, fetching beacons from drand's relays directly. Phones can verify each batch on the day, as soon as it's published.
- **`glassbowl-verify`** ([`packages/glassbowl-verify`](../packages/glassbowl-verify/README.md)): the same checks on your own machine, from a downloaded bundle. Exit code `0` when the draws check out, `1` when something doesn't match, `2` when the check couldn't finish.
- **Your own:** [`spec/glassbowl-draw-v1.md`](../spec/glassbowl-draw-v1.md) is precise enough to write one, and [`vectors/`](../vectors/README.md) holds the test vectors every implementation must reproduce byte for byte.

The two verifiers are kept in agreement by `vectors/bundles/`: a real event drawn against drand quicknet and tampered copies of it, each with the verdict it must get. Both run every case.

## The algorithm contract

`glassbowl-draw/v1` must give the same winners for the same input forever, so:

- **Never change v1 behaviour.** Any change to output bytes for the same input is a new algorithm version, not a fix.
- **Python, TypeScript and the Rust core move together.** A behaviour change lands with updated vectors, and every implementation passes them.
- **Determinism only.** No clocks, no system randomness, no floats, no dict-order or locale dependence in anything hashed or sampled.
- **Canonical JSON is RFC 8785 (JCS)**, values limited to strings, booleans and integers with |x| < 2^53. The encoder rejects anything else.
- Seed derivation stays in its own function, separate from sampling (so another seed source could be added later without touching sampling).
