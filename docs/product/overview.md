# Overview

Glassbowl is a hosted tool for event organisers to run multi-round raffle draws: genuinely random, publicly verifiable draws in batches per round, a live projector view and audited redraws. The name comes from a raffle bowl made of glass, so everyone can see inside.

Related: [How a draw works](draws.md) · [Verification](verification.md) · [Architecture](../code/architecture.md)

## Who uses it

| Who | Where | What they do |
|---|---|---|
| **Organiser** (event owner) | Web app | Signs in by email link, creates an event, uploads the entry list, sets up rounds, locks the list in, and buys an Event Pass if the event needs one. |
| **Operator** | Web app, operator console | Helps the owner run the event: sets up rounds, uploads and locks in the list, draws batches, redraws no-shows and voids. The event's details, people, plan and logo stay the owner's. Invited by the owner (paid plans only). |
| **Audience** | Projector, own phone | Watches winners appear on the presenter window, and checks any batch on the audit page with one tap. No account. |
| **Sceptic** | `glassbowl-verify` | Downloads the event's audit bundle and checks every draw on their own machine. |

## Why anyone can trust a draw

Four requirements shape the design:

- **Verifiable by anyone**, not "trust the log".
- **No re-rolling**: a redraw must not hand the operator fresh randomness to fish with.
- **Live suspense**: nobody, Glassbowl included, can compute winners before they're revealed.
- **Privacy**: entry lists can hold personal data, and only the public parts are published.

The answer is *commit, then reveal*: before each batch, Glassbowl publishes a commitment to the entry pool, the batch's settings and a **future** round of the [drand](https://drand.love) randomness beacon. Winners follow deterministically from that commitment and the beacon's value once drand publishes it. [How a draw works](draws.md) walks through it.

## Concepts

| Term | Meaning |
|---|---|
| **Event** | One raffle, owned by one account. It has an entry list, rounds, a plan and a permanent public audit page. |
| **Entry** | One row of the uploaded list: a person or a ticket. An entry can win at most once per round. "One win per person" means uploading one row per person. |
| **Entry ID** | The public identifier shown on the projector (`GB-0001`… when the list has none). Everything else in the row is private. |
| **Freeze** (lock in) | Fixes the list's IDs and order for good and publishes its Merkle root, the **pool root**. Draws need a frozen list. |
| **Round** | A prize with a number of winners, drawn in batches. Rounds are drawn in order. By default, winners of earlier rounds are excluded (`prior_winners: EXCLUDE`, settable per round). |
| **Batch** | A group of winners drawn together against one drand beacon. Its size is the round's batch size, or the winners still to draw if fewer. |
| **Commitment** | What's published before a batch: pool root and size, batch size, alternates, prior-winner rule, the drand round and the previous commitment's hash. |
| **Beacon** | drand quicknet's signed random value for one round (every 3 s). Each batch commits to a round about 10 s ahead. |
| **Alternates** | Extra positions in a batch's committed sequence that redraws take, in order. Default: the batch size. The app and its messages call them reserves. |
| **Redraw** | Replaces one winner (a no-show) with the batch's next alternate. Nobody picks the replacement. |
| **Void** | Cancels a batch or a whole round, with a public reason. The voided batch stays in the log; drawing again needs a new commitment to a later beacon round. |
| **Audit log** | The event's append-only, hash-chained record of every change. It becomes public, so it holds account IDs, never emails. |
| **Audit bundle** | One JSON file with everything needed to verify the event offline. |
| **Live view** | Per round: whether results reach the projector and phones as they're revealed, or only when the round is complete. |
| **Plan** | `FREE`, `PASS` (the one-off Event Pass) or `CUSTOM` (a per-event limit, unused in v1 until #50). See [Plans and payments](plans-and-payments.md). |

## Product decisions

These are settled; changing one is a product decision, not a refactor.

- **Randomness:** commit, then reveal against drand quicknet, one beacon per batch. If drand is unavailable for about 2 minutes, the batch is voided and the next draw recommits.
- **Redraws:** a single-winner redraw takes the next position in the committed sequence. Voiding a batch or round needs a new commitment. Nothing is ever overwritten.
- **Presenting:** the operator picks how each batch is revealed: **whole batch** (the default; up to 10 winners per screen in a 5 × 2 grid, Next for the next 10) or **one at a time**. Either way winners appear in the committed order. The 10 is a presenting limit only; batch size isn't capped.
- **Verification is never paywalled.** Every plan gets per-batch commitments, the Verify button, the CLI and a permanent audit link.
- **Online only** for v1; offline mode is deferred.
- **Data protection:** Glassbowl processes entry lists on the organiser's behalf (the organiser is the controller; the terms are on `/dpa`). Data is hosted in the EU (Frankfurt), and private columns are deleted after the event, or sooner by the owner (see [Entry lists](entry-lists.md)). The privacy notice (`/privacy`) and terms of use (`/terms`) are public pages in the web app.
