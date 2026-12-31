# Plans and payments

Every event starts free. A one-off Event Pass lifts its limits, up to 3,000 entries; larger events are coming later. Verification is the same on every plan.

Related: [Overview](overview.md) · [Entry lists](entry-lists.md) · [Configuration](../operations/configuration.md)

## Plans

| | Free | Event Pass |
|---|---|---|
| Price | $0 | $9 once, per event |
| Entries | 1,000 | 3,000 |
| Rounds | 3 | Unlimited |
| Operators | Owner only | Up to 3, invited ones included |
| Presenter badge | "Powered by Glassbowl" | Organiser logo, or none |
| Live free events | Two at a time per account | |
| Verification | Everything | Everything |

- Limits are checked at the freeze, when a round is added and when an operator is invited. A request over a limit gets 402 `plan_limit_exceeded`, whose details say what lifts it: `lift: "event_pass"`, or `null` when nothing does (over the Event Pass).
- Two free events per account can be live at a time (`FREE_LIVE_EVENTS` in `rules/plans.py`). An event counts as live from the freeze until the end of its event day, and at least until the end of the day after the freeze, both in the event's time zone (UTC when it has none). That end is fixed at the freeze (`live_until`). An Event Pass event doesn't count.
- A third is refused at the freeze with 402 `plan_limit_exceeded`, `limit: "free_events"`, `allowed: 2`, and `live`: the other live free events, soonest to end first, as `{"name", "live_until"}`, so the app can say when the first slot frees up.
- Before that, the owner's read of a free event that isn't locked (`GET /events/{id}`, and the answers to `POST /events` and `PATCH /events/{id}`) carries `live_events`: `{"cap", "others": [{"name", "live_until"}], "would_be_live_until"}`, the last from the same rule with the server's clock. The lock step shows from it what locking would use, and disables the lock when no slot is left. It's `null` for a paid or locked event, and for operators.
- Without a draft to ask about, `GET /me` carries the account's own `live_events` as an owner: `{"cap", "others": [{"name", "live_until"}]}`, every live free event it owns, soonest to end first (an operator's shows only their own). New event and the events list read it to say when both slots are taken. It's worked out on request (one indexed query), never on a timer.
- The plan is bound to the event once its list is frozen: it can't change after that (a trigger enforces it).
- Plan changes are logged (`plan.changed`, never billing details), so the public log shows an event's plan.

## Buying an Event Pass

Through Polar's hosted checkout, one-time. **Polar is the reseller and the merchant of record:** it sells the pass to the organiser, collects and remits VAT and sales tax, and handles refunds and disputes. Card details never reach Glassbowl's domains. The server talks to Polar through its Python SDK (`polar-sdk`, API version 2026-10), in `integrations/payments.py` only.

- **Checkout:** `POST /events/{id}/checkout` (owner only) answers `{"url"}`, Polar's payment page, for a free event whose list isn't frozen.
  - While the event's last checkout is still live, the same URL comes back, so a second tab or a reload doesn't lead to paying twice. Live means Polar hasn't marked it expired or failed, and it has more than 5 minutes left; a confirmed or succeeded one counts as live, so a payment going through isn't followed by a second. Once its order is recorded, though, it's spent: an event refunded back to Free gets a new checkout.
  - The checkout carries `event_id` and `plan: PASS` in its metadata, which Polar copies onto the order.
  - It also carries the owner's email (`customer_email`), so Polar's page opens with it filled in; the buyer can change it. If Polar refuses the address (it turns away some, `example.com` among them), the checkout is created again without it.
  - Polar sends the organiser back to the setup step named in the optional body `{"step": "details" | "check" | "rounds" | "lock"}` (default `check`), with `?checkout=done`; the checkout page's back link adds `?checkout=cancelled`. The Buy button says Polar runs the checkout and sends them back here. It's the main button where the step can't go on without the pass (the list's size, Free's live events), and a secondary one at the rounds and the logo, where Continue still works.
  - **The pass on its way:** `GET /events/{id}` carries `pass_checkout` while a free, unlocked event's last checkout is pending (no order recorded for it): `{"status": "open"}` while it's unpaid, `{"status": "paid"}` once Polar says it's confirmed or succeeded. It's `null` otherwise, including when Polar calls the checkout expired or failed, when the checkout expired over a day ago (abandoned, or paid long enough ago that the webhook would have landed: Polar isn't asked), or when Polar can't be reached (the read still answers). Every member sees it. Only this read asks Polar, giving up after 3 seconds, through an in-memory cache that holds each checkout's status for 30 seconds, and a failure for 20, so an outage costs one wait per checkout rather than one per page open. Nothing refreshes it: an idle server asks nothing, and a restart only means asking once more. Buy's own check of an earlier checkout asks Polar afresh, with the client's usual timeout. The events list, `POST /events` and `PATCH /events/{id}` answer `null` without asking.
  - Back on the step with `?checkout=done`, after a reload in that tab, or in any tab or on any device whose read says `paid`, the setup polls the event until the pass lands (an info note, "Payment received, updating your event…"; after 30 answers an amber warning that it's taking longer than usual, which isn't an error). The wait belongs to the whole setup, not the step, so moving between steps doesn't restart it, and its note shows on every step, for operators too; the entries and columns steps say the pass is on its way rather than offering it. A server that knows the checkout is paid beats Polar's back link in another tab, so nobody is told "Nothing was charged" after paying. Meanwhile the limit the organiser hit stays on screen with "Your Event Pass is on its way" in place of the Buy button, so the page keeps its plan and nothing past the Free limit (a 4th round, say) is offered before the pass arrives. When it lands, a gold note names the event and what the pass added (up to 3,000 entries, unlimited rounds, up to 3 operators, the logo on the projector), with links for the owner to invite operators and add the logo. That note shows on the step the pass arrives on, until it's closed or the organiser moves to another step.
  - A list over the pass's 3,000 entries gets 402 `plan_limit_exceeded` with `lift: null` instead: the Event Pass is the largest plan for now. Check IDs says the list is more than any plan covers yet, on a ticket without the pass's stub, and the entries and columns steps say it can carry on but won't get past Check IDs.
  - Without `GB_POLAR_ACCESS_TOKEN` and `GB_POLAR_EVENT_PASS_PRODUCT` it answers 503 `payments_unavailable`.
- **Webhook:** `POST /polar/webhook`, signed with `GB_POLAR_WEBHOOK_SECRET` as Standard Webhooks sign (`webhook-id`, `webhook-timestamp`, `webhook-signature`). The SDK checks the signature against the raw body under either of Polar's secret formats, and refuses deliveries over 5 minutes old (400 `invalid_webhook`). It acts on `order.paid`, `order.refunded` and `dispute.created`, and answers 200 to every other type, even one the SDK can't read. Subscribe the endpoint to those three events only, in the Raw format and on **API version 2026-10**, the version the SDK's models read: a payload of another version that doesn't load is refused, and the error names its version. A prevented dispute (one Polar refunded to head off) isn't logged as a dispute: its refund is.
- **Idempotency:** each delivery is handled once, by its `webhook-id` (`handled_webhooks`), and each order is recorded once (`payments`), in the same transaction as the effects. A failure is retried by Polar, and a redelivery changes nothing.

### Effects

- A paid order (`order.paid`) puts a free, unfrozen event on the Event Pass. Its amount is what the organiser paid, tax included (`total_amount`).
- A payment that can't apply (the list is already frozen, or the event already has a pass) is logged with `applied: false`, at error level, for a manual refund.
- A full refund before the freeze puts the event back on Free, if that payment is what put it on the pass and no other payment still covers it. After the freeze the plan stays, as it's bound to the event. `order.refunded` carries the order's refunds so far: a refund is full when the order's status is `refunded`, and the amount refunded is `refunded_amount` plus `refunded_tax_amount`.
- A refund or dispute for an order the webhook hasn't recorded yet (Polar doesn't promise order) is refused with 409 `payment_not_recorded` when it's an Event Pass, so Polar retries it after the payment; other orders are ignored. A refund carries the order's metadata; for a dispute, the order is looked up in Polar.
- Disputes (`dispute.created`) are logged, amount and tax together. Polar answers them as the merchant of record. Not followed yet: `dispute.updated` (won or lost).

### What's public

`payment.received` (`plan`, `amount`, `currency`, `applied`), `payment.refunded` (`amount`, `currency`, `full`) and `payment.disputed` (`amount`, `currency`), with amounts in the currency's smallest unit. Never card or billing details: those stay with Polar, and `payments` keeps only the order, its checkout, the amounts and whether it applied.

## Larger events

There's no plan above the Event Pass in v1: custom plans were withdrawn ([#74](https://github.com/glassbowl-ph/glassbowl/issues/74)) until a designed system replaces them ([#50](https://github.com/glassbowl-ph/glassbowl/issues/50)). The pricing page shows "Larger events" as coming soon, with nothing to click, and a list over 3,000 entries is told the Event Pass is the largest plan for now, with no quote or contact offer.

The `CUSTOM` plan value and its limit enforcement stay (migration 0007), so #50 can decide whether to keep them; nothing in v1 puts an event on it. No route can change a plan, and event create and update refuse fields they don't know (422).

## Organiser logo

An Event Pass event can replace the presenter window's "Powered by Glassbowl" badge with its own logo.

- `PUT /events/{id}/logo` (owner, multipart `file`) takes a PNG or SVG of up to 256 KB and 4,096 pixels a side, and answers `{"url"}`. A Free event gets 402 `plan_limit_exceeded` with `limit: "logo"`. `DELETE /events/{id}/logo` removes it.
- **SVGs are allowlisted, not cleaned:** only a fixed set of elements (shapes, text, gradients, clipping, masks and filters; no scripts, links, images, foreign content or animation), every reference pointing inside the file (`#id`, `url(#id)`), and no document type, processing instructions, encodings other than UTF-8, editor attributes, CSS escapes or at-rules. Anything else is refused with 422.
- **Serving:** `GET /public/events/{id}/logo/{sha256}` (and `HEAD`, with the same headers), immutable and cached for a year (a new upload gets a new URL), with a `sandbox` Content-Security-Policy, `nosniff` and `Content-Disposition: attachment`. A replaced or removed logo answers 404 at the origin, though caches may keep old copies; the projector stops asking for it within a minute.

## Testing payments locally

In Polar's sandbox (`sandbox.polar.sh`), with `GB_POLAR_SERVER=sandbox`:

1. Create the Event Pass product (one-time, $9) and an organization token with `checkouts:write` and `orders:read`; put both in `.env`.
2. Expose the API with a tunnel (Polar must reach it over HTTPS), and add a webhook endpoint at `https://<tunnel>/polar/webhook`, Raw format, API version 2026-10, for `order.paid`, `order.refunded` and `dispute.created`. Put its `whsec_…` secret in `.env`. A quick tunnel (such as `cloudflared tunnel --url`) gets a new URL every time it starts, so update the endpoint's URL in Polar's sandbox to match each time; otherwise payments go through but their webhooks never arrive, and the setup waits until it says the payment is slow.
3. Buy the pass from an event's setup page and pay with one of the test cards Polar's sandbox documents.
