# How a draw works

Each batch of winners is committed first and revealed later against a drand beacon that didn't exist at commit time. This page follows one batch from the operator's click to the projector, then covers redraws, voids and what happens when drand is down.

Related: [Overview](overview.md) · [Verification](verification.md) · [Live updates](live-updates.md) · [The algorithm spec](../../spec/glassbowl-draw-v1.md)

## Rounds

The owner sets up each round (`POST /events/{id}/rounds`): prize, total winners, batch size, alternates (default: the batch size), `prior_winners` (`EXCLUDE` by default, or `INCLUDE`) and live view. Winners and batch size are whole numbers from 1 to 20,000, alternates from 0, and a batch can't be bigger than the round; the round editor checks these before saving, and the API's 422 names the field with a sentence the form shows under it ("Per batch can't be more than the winners."). Round 1 has no earlier winners, so its editor doesn't offer `prior_winners`. Settings can change until the round's first batch is committed and stay fixed after that, even if that batch is voided. Round n+1 can't start until round n has all its winners.

An entry wins at most once a round, so a round can't ask for more winners than its pool (`rules/rounds.py`): a round that lets earlier winners win again (and round 1) has at most the list's entries; one that leaves them out has at most the entries less every earlier round's winners, counted at each round's full size (the worst case, so a round that passes can always be drawn unless redraws intervene). The freeze checks every round, and once the list is frozen, adding or editing a round checks the change: either way a round too large is 422 `round_too_large`, naming the round and its maximum ("Round 3 · Hampers asks for 5 winners, but only 2 entries are left once earlier rounds' 8 winners are left out."), with `details {round, winners, maximum}` and, for the round being saved, `fields.winners`, which the round editor shows under Winners. A change is refused only for the round saved or a round it newly breaks, so an event frozen before the rule with a round already too large can still change its other rounds; nothing already frozen is rechecked or repaired. Such a round is caught at its first batch instead, while it can still be edited: if its winners are more than the entries it draws from (its real pool, so earlier winners who won twice count once), the commit is 422 `round_too_large` with the same sentence and details, and the console's first-batch card and the projector's confirm card show the warning, with Edit round N on the console, and keep the lock-in off. Its other rounds, and everything already drawn, are unaffected. Setup's Check IDs and Lock in steps warn about each round too large, in the same words with a link to the rounds, and Lock in stays off until every round fits.

Redraws can still take a round's pool below its next batch: each redrawn entry stays out for the rest of the round. The console and the projector compare the round's `eligible` count with the next batch (capped at the winners left) and don't offer that draw, saying why ("Round 1 has too few entries left to draw: only 4 can win, and the next batch needs 5."), adding "Void batch N to put its entries back." when the latest batch's redraws took them. The server refuses it too: 409 `draw_rule`, with that sentence and `details.rule` `POOL_TOO_SMALL`. Other engine refusals give the engine's own sentence, never its code, which stays in `details.rule`. Voiding the batch puts its entries back.

## One batch, start to finish

```mermaid
sequenceDiagram
    participant Op as Operator console
    participant API as API server
    participant DB as Postgres
    participant D as drand quicknet
    participant P as Projector and phones
    Op->>API: POST /events/{id}/rounds/{n}/batches
    API->>D: latest round (verified)
    API->>DB: lock event, replay draw log
    API->>DB: log draw.commit (beacon round about 10 s ahead), add pending batch
    API-->>Op: 201 the commitment
    DB-->>Op: NOTIFY: commit record (SSE)
    P->>API: poll version (sees the commitment)
    Note over API,D: about 10 s: the on-stage drumroll
    API->>D: fetch and verify the beacon (resolver)
    API->>DB: lock event, log draw.reveal, delete pending batch
    DB-->>Op: NOTIFY: reveal record (SSE)
    P->>API: poll version, fetch the result (cached, immutable)
```

1. **Commit.** Anyone with the owner or operator role can draw the next batch, once the list is frozen. Under the event's row lock, the server replays the draw log, then commits the next batch to the drand quicknet round `GB_DRAWS_BEACON_LEAD` ahead by its clock (10 s by default). It logs a `draw.commit` record and adds a row to `pending_batches`.
2. **Guards before committing:**
   - It asks drand for its latest published round, verified. A commitment to a round already published is refused (409 `beacon_round_already_past`: the server's clock is behind). If drand can't be reached, nothing is committed (503 `beacon_unavailable`).
   - Just before logging, at least `GB_DRAWS_BEACON_MIN_LEAD` (3 s) must remain, by the server's clock and by drand's latest round plus the time since it was fetched. Otherwise (a slow replay or database) nothing is committed (503 `beacon_lead_too_short`), and drawing again picks a later round.
   - A new batch while one is pending is refused.
3. **Reveal.** The **resolver** runs inside the server process. For each due pending batch it fetches and verifies the beacon. Then, holding the event's lock and only if the pending row is still there, it logs `draw.reveal` and deletes the row in one transaction. So each batch resolves exactly once, across restarts and concurrent instances, with no client connected.
4. **Show.** The operator console gets every audit record over Server-Sent Events. The projector and phones poll a cheap version endpoint and fetch immutable results (see [Live updates](live-updates.md)).

### The draw log is the audit chain

`draw.commit`, `draw.reveal` and `draw.void` records carry the draw engine's own event JSON under `"event"`; reveals also carry the beacon's signature. Every batch, winner and commitment the API shows is `glassbowl_draw.raffle.replay_json` over those events, with the event's UUID as the raffle ID. The server and every verifier run the same code on the same log.

### The resolver stays quiet when idle

The database is on Neon's free plan, whose compute sleeps only after 5 minutes without a query, and the budget is 100 compute-hours a month. So **nothing on a timer may query Postgres while idle**. The resolver checks `pending_batches` once at startup (picking up batches left by a restart), sleeps until the earliest is due, retries every `GB_DRAWS_RESOLVER_INTERVAL` (1 s) until it's resolved, and with nothing pending waits for a commit in its own process to wake it. With several instances, each resolves its own commits; another instance's commit is seen at the next wake or restart.

## When drand is down

The resolver tries drand's relays. If drand stays unavailable for `GB_DRAWS_BEACON_UNAVAILABLE_AFTER` (2 minutes), the batch is voided with reason `BeaconUnavailable`, and the next draw commits it afresh to a new future round. An open console makes that draw itself straight away (see [the web app](../code/web.md)), so the operator sees the batch locked in again with nothing revealed. If relays served only forged beacons, the reason is `BeaconSignatureInvalid`; each forged beacon is logged at error level and the other relays are tried.

If the venue loses its connection mid-batch, nothing is voided: the server fetches drand and reveals on its own, and the console and projector show the result when they reconnect.

## Redraws

`POST /events/{id}/rounds/{n}/batches/{b}/redraws` (owner or operator, with `entry_id` and a mandatory `reason`). The winner is replaced by the batch's next unused alternate in the committed sequence; nobody picks it. The redrawn entry stays out of the pool for the rest of the round.

- Only the latest batch can be redrawn: committing the next batch closes it (409 `round_closed`).
- When the alternates run out (409 `alternates_exhausted`, with the message "this batch has no reserves left; void it to draw again"), voiding is the only way forward. The console shows how many the newest batch has left (from its commitment: `min(poolSize, batchSize + alternates)` positions, less the batch size and the redraws so far) and turns Redraw off at none.

## Downloading winners

`GET /events/{id}/rounds/{n}/batches/{b}/winners.csv` (owner or operator, as for viewing the event) gives a revealed batch's winners as a CSV file named like `round-1-batch-2-winners.csv`, with the columns `round`, `batch`, `position`, `id` and `label`. Rows follow the committed order, and a redraw's replacement takes the place of the winner it replaced. The label is blank once the event's private columns are deleted. Cells are protected against spreadsheet formula injection, as in the list export. A download changes nothing, so it leaves no audit record.

A batch that isn't revealed yet (409 `batch_not_revealed`) or was voided (409 `batch_voided`) has no file. The console links each revealed batch with "Download winners (CSV)".

## Voids

Owner or operator, with a mandatory `reason`, which goes into the public audit log (so it shouldn't name people). A void from the console names who voided in its `draw.void` record (`by`, an account ID), as a redraw does in `draw.redraw`; the server's own voids (`BeaconUnavailable`, `BeaconSignatureInvalid`) carry no `by`.

- `POST /events/{id}/rounds/{n}/batches/{b}/void` voids the latest batch.
- `POST /events/{id}/rounds/{n}/void` voids every batch of the latest round, newest first.

A voided batch stays in the log with its winners and reason; drawing again commits it afresh to a later beacon round. A pending batch can be voided only before its beacon round is due (409 `beacon_due` after that, because anyone could then work out its winners: it's revealed first). Voiding it removes it from `pending_batches`, so it's never revealed.

## Reading a round

`GET /events/{id}/rounds/{n}` gives the round's settings, winners drawn so far, `eligible` (how many entries the next batch would draw from, by the pool rule below; for the console only) and its batches: status, commitment and hash, beacon round and reveal time, winners with labels, redraws and void reason.

A commit request may name the batch it expects (`{"batch": k}`). If the console and the presenter both press Draw, the second gets 409 `batch_already_drawn` and nothing is drawn twice. Both screens name the batch on every draw.

## The algorithm, in one paragraph

The commitment for batch k of round R is `{raffleId, round, batch, poolRoot, poolSize, batchSize, alternates, priorWinners, beaconRound, prevCommitmentHash}`, hashed as RFC 8785 canonical JSON; the pool is the entries still eligible at that moment, Merkle-rooted RFC 9162-style. The seed is `SHA-256("glassbowl-draw/v1" ‖ beaconRandomness ‖ commitmentHash)`, the stream `HMAC-SHA256(seed, u64be(i))`, and winners come from unbiased rejection sampling and a partial Fisher–Yates shuffle over the pool in leaf order: the first `batchSize` positions win, and redraws take the next ones. [`spec/glassbowl-draw-v1.md`](../../spec/glassbowl-draw-v1.md) is the normative version.
