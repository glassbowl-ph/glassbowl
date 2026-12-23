# glassbowl-draw/v1

How Glassbowl draws raffle winners, precisely enough that anyone can reimplement it and check a published raffle without trusting Glassbowl. The Rust core in [`crates/glassbowl-core`](../crates/glassbowl-core) is the reference implementation; the files in [`vectors/`](../vectors) are the conformance tests (see [Test vectors](#11-test-vectors)).

**Status:** stable. Any change that alters an output for the same input is a new algorithm version (`glassbowl-draw/v2`), never an edit to this one.

## 1. Overview

For each batch of winners:

1. The organiser's server publishes a **commitment**: the exact pool of eligible entries (as a Merkle root), the batch settings, the previous commitment's hash, and a **future** round of the [drand](https://drand.love) quicknet beacon.
2. drand publishes that round's randomness, signed by its network. Nobody, including the organiser, can know or influence it in advance.
3. The winners follow deterministically from the randomness and the commitment hash.

Anyone holding the frozen entry list, the event log and the drand rounds can replay the whole raffle and must get the same winners.

## 2. Notation

- `‖` is byte concatenation. `SHA-256` and `HMAC-SHA256` are as in FIPS 180-4 and RFC 2104.
- `u64be(x)` is `x` as 8 bytes, unsigned, big-endian.
- `hex(b)` is lowercase hexadecimal with no prefix. Hashes in JSON are `hex` strings of 64 characters.
- Lists are 0-indexed. `floor` rounds towards negative infinity.

## 3. Canonical JSON

Everything that is hashed is first encoded as canonical JSON: [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) (JSON Canonicalization Scheme), UTF-8, with a restricted value domain:

- strings, `true`, `false`, arrays, and objects with string keys;
- integers `x` with `-(2^53 - 1) ≤ x ≤ 2^53 - 1`;
- strings (values and keys) must be valid Unicode: a string containing an unpaired surrogate, which JavaScript allows, has no UTF-8 encoding and must be rejected, not replaced.

An encoder **must reject** anything else: non-integer numbers, integers outside that range, and `null`. With no floats, RFC 8785's number formatting reduces to plain decimal integers.

Reminders from RFC 8785: no insignificant whitespace; object keys sorted by their UTF-16 code units (so a key containing U+1F600, encoded as the surrogate pair D83D DE00, sorts before U+FB01); strings escape only `"`, `\` and U+0000 to U+001F (using `\b \f \n \r \t` where they exist, else `\u00XX` in lowercase hex); all other characters, including U+2028 and U+2029, are written as UTF-8.

`canonical(v)` below means these bytes.

## 4. Entries and the pool root

An **entry** is one row of the organiser's list: a public ID (a string, unique in the list) and private columns (an object of string to string, such as name or email). The list is **frozen** before the first commitment; its order is fixed from then on.

The **leaf bytes** of an entry are

```
leaf = canonical({"id": publicId, "private": hex(SHA-256(canonical(privateColumns)))})
```

so a commitment binds each entry's private data without revealing it. An entry with no private columns uses `{}`. The public ID and every private column name and value must be strings.

The **pool root** of an ordered list of leaves `L` of length `n ≥ 1` is `MTH(L)`, the Merkle tree hash of RFC 9162 §2.1.1 (identical to RFC 6962 §2.1):

```
MTH([d])  = SHA-256(0x00 ‖ d)
MTH(L)    = SHA-256(0x01 ‖ MTH(L[0:k]) ‖ MTH(L[k:n]))   for n > 1,
            where k is the largest power of two smaller than n
```

An empty pool has no root; it is an error.

## 5. Commitments

The commitment for batch `k` of round `R` is this object:

| Key | Value |
|---|---|
| `raffleId` | string identifying the raffle |
| `round` | `R`, from 1 |
| `batch` | `k`, from 1 within the round |
| `poolRoot` | `hex(MTH(pool leaves))`, the pool as defined in [§9](#9-replaying-a-raffle) |
| `poolSize` | number of entries in the pool |
| `batchSize` | number of winners, ≥ 1 |
| `alternates` | number of replacement positions for redraws, ≥ 0 (by default equal to `batchSize`) |
| `priorWinners` | `"EXCLUDE"` or `"INCLUDE"` (see [§9](#9-replaying-a-raffle)) |
| `beaconRound` | the drand quicknet round the batch will use |
| `prevCommitmentHash` | the previous commitment's hash in this raffle, voided ones included; 64 zeros for the first |

`commitmentHash = SHA-256(canonical(commitment))`. The chain through `prevCommitmentHash` fixes the order of every commitment, so none can be dropped or reordered unnoticed.

## 6. The beacon

Glassbowl uses the drand **quicknet** chain:

| | |
|---|---|
| Chain hash | `52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971` |
| Scheme | `bls-unchained-g1-rfc9380` (BLS12-381; signatures on G1, public key on G2) |
| Public key | `83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a` |
| Genesis | Unix time `1692803367`; period 3 seconds |

Round `r` is published at `genesis + (r − 1) × 3`; the latest round at time `t` is `floor((t − genesis) / 3) + 1`.

A relay answers `GET https://<relay>/<chainHash>/public/<round>` with JSON `{"round": <integer>, "signature": <hex>, "randomness": <hex>}`. The signature is a 48-byte compressed G1 point and the public key a 96-byte compressed G2 point, both in the ZCash serialisation used by drand. A not-yet-published round is answered with HTTP 425.

A beacon is genuine when **both** hold:

1. `signature` is a valid BLS signature by the public key above on the message `SHA-256(u64be(round))`, hashed to G1 with the domain separation tag `BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_` (RFC 9380). The signature must decode to a point in the G1 subgroup.
2. `randomness == SHA-256(signature)`.

Verifiers must use the public key above, never one served by a relay. A relay can then withhold a beacon but never forge one. If no genuine beacon for the committed round can be obtained, the batch is voided and recommitted to a later round ([§9](#9-replaying-a-raffle)).

## 7. The seed

```
seed = SHA-256("glassbowl-draw/v1" ‖ randomness ‖ commitmentHash)
```

with the label as its 17 ASCII bytes, `randomness` the beacon's 32 bytes and `commitmentHash` the 32 bytes of [§5](#5-commitments).

## 8. Drawing from a seed

**Stream.** Block `i` (for `i = 0, 1, 2, …`) is `HMAC-SHA256(key = seed, message = u64be(i))`. Each 32-byte block yields four values, read as `u64be` from bytes 0–7, 8–15, 16–23 and 24–31. Values are consumed in order: all four from block 0, then block 1, and so on.

**uniform(n)** for `n ≥ 1`: take the next value `x`; while `x ≥ 2^64 − (2^64 mod n)`, discard it and take the next; return `x mod n`. Rejecting the top of the range removes modulo bias. Even `uniform(1)` consumes one value.

**Draw order.** Given the pool as a list `P` of length `m` (in pool order), produce positions lazily:

```
for p = 0, 1, …:
    j = p + uniform(m − p)
    swap P[p] and P[j]
    emit P[p]
```

This is a partial Fisher–Yates shuffle. Only as many positions as needed are produced, and so only as many stream values are consumed.

**Batch result.** The drawn **sequence** is the first `min(poolSize, batchSize + alternates)` positions. The **winners** are its first `batchSize` entries; the rest are alternates, used in order by redraws.

## 9. Replaying a raffle

A raffle is its `raffleId`, the frozen entry list and an ordered event log. The `raffleId` must be a string that canonical JSON accepts ([§3](#3-canonical-json)), and entry IDs must be unique; inputs that break either are not valid at all, and replay doesn't start. Replaying produces every batch in commit order, voided ones included, each with its pool, commitment, sequence, winners, replacements and status (`COMMITTED`, `REVEALED` or `VOIDED`).

A batch **counts** unless it is voided. Voided batches stay in the commitment chain (and their `beaconRound` still has to be exceeded by the next commit) but have no other effect.

Two terms used below:

- the **latest batch** is the last batch committed, whatever its status, voided included;
- the **latest counting batch** is the last batch that isn't voided.

### Events

Events are JSON objects with a `type` and exactly these keys:

| `type` | Keys | Effect |
|---|---|---|
| `commit` | `round`, `batch`, `batchSize`, `beaconRound`; optional `alternates` (default: `batchSize`) and `priorWinners` (default: `"EXCLUDE"`) | computes the pool and appends a new batch with its commitment, which always carries both optional values explicitly |
| `reveal` | `round`, `batch`, `beaconRandomness` | the batch's sequence and winners follow from the seed ([§7](#7-the-seed), [§8](#8-drawing-from-a-seed)) |
| `redraw` | `round`, `batch`, `entryId`, `reason` | replaces one winner (a no-show, say) with the next alternate, in the same slot |
| `disqualify` | `round`, `entryId`, `reason` | removes an entry from the pools of batches committed later in that round |
| `void` | `round`, `batch`, `reason` | cancels a batch: it stops counting |

### Validation

Events are processed in log order. Each event is first checked on its own, just before the rules below are applied to it; failures are `INVALID_EVENT`, reported at that event's index like any other error. So an earlier event that breaks a rule is reported before a later malformed one.

- the event is a JSON object;
- `type` is one of the five above; no key is missing and there are no other keys;
- `round`, `batch`, `batchSize`, `alternates` and `beaconRound` are JSON integers (not `true`, not `1.5`, not `"2"`) with `round`, `batch`, `batchSize`, `beaconRound` ≥ 1, `alternates` ≥ 0, and all ≤ 2^53 − 1;
- `priorWinners` is exactly `"EXCLUDE"` or `"INCLUDE"`;
- `beaconRandomness` is exactly 64 lowercase hex characters;
- `entryId` and `reason` are strings with no unpaired surrogates.

### The pool

The pool for a batch in round `R` is the frozen list, **in list order**, without:

1. entries that won in a counting batch of round `R`, and entries replaced by a redraw in a counting batch of round `R` (no entry wins twice in a round, and a no-show stays out for the round);
2. entries disqualified for round `R` by events before this commit;
3. if the batch's `priorWinners` is `EXCLUDE`: the final winners of counting batches in earlier rounds. With `INCLUDE`, earlier rounds don't matter.

An entry replaced by a redraw never won, so it returns in later rounds, even under `EXCLUDE`.

A disqualification only shapes pools computed after it. It doesn't change a batch already committed: that batch's sequence, including its alternates, is fixed by its commitment.

### Rules

An event that passes validation but breaks a rule is rejected with the error code shown, and replay stops at it. Rules are checked in the order listed, so when an event breaks several, the first one's code is reported. Let `C` be the highest round among counting batches (0 if there are none).

- **commit**
  1. The latest batch, if any, must not be `COMMITTED` (awaiting its reveal). → `OUT_OF_SEQUENCE`
  2. Let `c` be the number of counting batches in round `C`. The commit must be for `(C, c + 1)` or `(C + 1, 1)`; when `C` is 0, only `(1, 1)`. → `OUT_OF_SEQUENCE`
  3. Every counting batch of the same round must have the same `priorWinners`. → `INCONSISTENT_ROUND_SETTINGS`
  4. `beaconRound` must be greater than the latest batch's `beaconRound`. → `BEACON_ROUND_NOT_LATER`
  5. The pool must hold at least `batchSize` entries. → `POOL_TOO_SMALL`
- **reveal**: `(round, batch)` must be the latest batch, and it must be `COMMITTED`. → `OUT_OF_SEQUENCE`. A replayer trusts the randomness given; a verifier also checks it against the beacon ([§6](#6-the-beacon), [§10](#10-verifying-a-published-raffle)).
- **redraw**
  1. `(round, batch)` must be the latest batch, and it must be `REVEALED`. → `OUT_OF_SEQUENCE`. So committing the next batch, or voiding this one, closes its redraws.
  2. `entryId` must be one of the batch's current winners. → `NOT_A_WINNER`. An entry already replaced is no longer a winner; a replacement can itself be redrawn.
  3. With `r` redraws already applied to this batch, the replacement is `sequence[batchSize + r]`. If that index is past the end of the sequence, → `ALTERNATES_EXHAUSTED` (void the batch instead). The replacement takes the replaced winner's slot in the winners list.
- **disqualify**
  1. `entryId` must be in the list. → `UNKNOWN_ENTRY`
  2. `round` must not be below `C` (a later round is fine). → `OUT_OF_SEQUENCE`
  3. The entry must not be a winner in a counting batch of that round. → `ALREADY_WON` (redraw it instead)
- **void**: `(round, batch)` must be the latest counting batch, whatever its status. → `OUT_OF_SEQUENCE`. Voiding a whole round means voiding its batches from the last one back.

## 10. Verifying a published raffle

Given the frozen list (public IDs and the hash of each entry's private columns, or the columns themselves), the event log and the published commitments:

1. Replay the event log ([§9](#9-replaying-a-raffle)). Every event must be accepted.
2. Check that each computed commitment, commitment hash, round and batch number equals the published one, in order.
3. For every `reveal`, fetch or obtain the beacon for the commitment's `beaconRound` and check it is genuine ([§6](#6-the-beacon)), with `randomness` equal to the event's `beaconRandomness`.
4. Check that the published winners of every counting batch equal the replayed ones.

## 11. Test vectors

The JSON files in [`vectors/`](../vectors) are generated on the reference implementation and are part of this specification. A conforming implementation must reproduce every value exactly. Each file has an `algorithm` field (`"glassbowl-draw/v1"`), a `description`, and data described by a JSON Schema (draft 2020-12) in [`vectors/schema/`](../vectors/schema):

| File | Covers | Schema |
|---|---|---|
| `canonical.json` | §3: accepted inputs with their exact canonical text, and inputs that must be rejected | `canonical.schema.json` |
| `merkle.json` | §4: the tree alone against the RFC 6962 reference leaves, and pools of 1, 2, 3, 7 and 1,000 entries with their roots (and leaf bytes, for all but the 1,000-entry pool) | `merkle.schema.json` |
| `sequence.json` | §7–8: seeds, stream blocks and values, crafted `uniform` cases at the rejection boundary, and the first positions of pools from 1 to 1,000 entries | `sequence.schema.json` |
| `raffle.json` | §5 and §9: whole raffles replayed from event logs, with every batch, or the index and code of the rejected event; plus malformed events that must fail validation | `raffle.schema.json` |

Conventions: hashes and bytes are lowercase hex strings; 64-bit values and `n` in `sequence.json` are decimal strings, since they exceed the integers JSON parsers keep exactly (2^53); positions are 0-based indices into the pool.
