# Accounts and security

Sign-in is passwordless, every event belongs to one tenant, and the free tier is protected against abuse without storing anything per request in Postgres.

Related: [Configuration](../operations/configuration.md) · [Entry lists](entry-lists.md) · [Architecture](../code/architecture.md)

## Sign-in

- `POST /auth/sign-in` emails a one-time link and a 6-digit code together, both valid for `GB_AUTH_SIGN_IN_LINK_LIFETIME` (15 minutes), so someone who asks on a laptop and reads mail on a phone can type the code instead of opening the link in the wrong browser. `POST /auth/sign-in/complete` redeems the link, and `POST /auth/sign-in/code` with `{email, code}` the code; either sets the `glassbowl_session` cookie: HttpOnly, SameSite=Lax, Secure in production, for `GB_AUTH_SESSION_LIFETIME` (30 days). The code is accepted as the email shows it (`481 203`) or run together.
- **One row, spent once:** the link and the code share one `sign_in_tokens` row, and using either spends both (too many wrong codes spend the code alone, below). A new request for the same address cancels its older link and code; one turned away by the per-inbox limit doesn't, since nothing new was sent.
- **Codes:** a code is looked up by address and code together, never by code alone, and compared in constant time. Each code gets 5 tries, right or wrong, counted in its row (`code_attempts`), so neither a restart nor a second instance resets them; the count goes up before the code is compared, in one `UPDATE`, so concurrent guesses can't get more between them. The fifth wrong one spends the code only: the link emailed with it keeps working until it's used or expires, since guessing the code says nothing about the link. Using the link or the right code spends both. Wrong answers are 401 `wrong_sign_in_code` with `details.attempts_left`, then `sign_in_code_spent`; with no live code for the address (none asked for, expired, used or replaced) it's `sign_in_code_expired`. Codes tried from one IP are also limited (`GB_LIMITS_SIGN_IN_CODES_PER_IP`).
- The database keeps only SHA-256 hashes of link tokens and session tokens, and of codes an HMAC-SHA256 keyed with `GB_AUTH_SIGN_IN_CODE_KEY` (with their row's link hash in the message). The key isn't in the database: a code has only a million values, so an unkeyed hash read from the table could be reversed at once.
- **One live code per address:** a request takes a transaction-level advisory lock on the normalised address before cancelling the older row and adding its own, so two requests at once can't leave two live codes.
- **Purging:** the retention sweep (see [entry lists](entry-lists.md#retention)) also deletes sign-in links and their codes once used or expired (each holds its email address in plain text) and sessions once expired. Like the rest of the sweep, it runs only when a request uses the database.
- **Verified email:** an account's `verified_at` is set the first time it uses a sign-in link or code. An invited operator's account has it unset until then. Freezing a list needs it on the account that freezes, owner or operator (403 `email_unverified`).

### Email

Email goes through Resend's HTTPS API (Render's free plan blocks SMTP), from `GB_EMAIL_SENDER` (`Glassbowl <noreply@mail.glassbowl.app>`) with `GB_EMAIL_RESEND_API_KEY`, a sending-only key.

- A server error, a rate limit (waiting as `Retry-After` asks, at most 2 s), a timeout (3 s to connect, 5 s per request) or an unreachable Resend is retried once with the same idempotency key. A refusal (bad key, sender or address) or a used-up quota isn't.
- Either way the caller gets 503 `email_unavailable` within 12 s, except an operator invite, which stands without its email: the membership remembers the failure (`invite_email_failed`), People shows it, and `POST /events/{id}/operators/{account_id}/invite` sends it again (owner only), answering with the member and whether it went this time. It sends after a failed send, or while the operator hasn't signed in yet (the email got lost; People offers Resend invite), and answers 409 once they have. Resending an invite that did go counts against `GB_LIMITS_SIGN_IN_PER_EMAIL` for their inbox, kept apart from the inbox's sign-in links so resends never stop the operator getting a code, and against `GB_LIMITS_SIGN_IN_OVERALL` for everyone (429 over either), so it can't flood an inbox or spend the email quota sign-in links share. The invite email names the event in its subject ("You're an operator on {event}") and links to the ordinary sign-in page with `next=/events/{id}` (never the address, which would land in browser history and request logs), where they sign in with that address and go straight to the event.
- Only the status and Resend's error name are logged, never the message, the address or the key.
- Each email goes as HTML with a `text/plain` version of the same message next to it (worded for text, as in the design), both rendered from the same inputs (`integrations/email_templates.py`; the design is in Penpot, page Emails). Addresses and event names are escaped in the HTML. The HTML follows the usual mail-client rules: one column at most 600 wide, tables and inline styles, light by default, with a dark version under `prefers-color-scheme: dark` for mail clients that support it (classes on the elements, overridden in a `<style>` block; the inline styles stay light for the rest). The logo is its only image, served by the web app at `/email/logo@2x.png` (made by `pnpm icons`), so the email still reads with images blocked.
- **Open and click tracking stay off** for `mail.glassbowl.app` in Resend. Click tracking would rewrite the one-time sign-in link through Resend's redirect, and opens aren't ours to watch.
- **The sign-in email** shows the code large, grouped `481 203` in mono, above the button and the written-out link; the plain-text version opens with who asked and how long the code works, then puts the code on a line of its own, then the link. The code stays out of the subject ("Your Glassbowl sign-in code"), the preview line and the plain text's first 150 characters (some phones preview from those), so it doesn't show on a lock screen. The operator invite names the event in its subject, says who added them and the address to sign in as, links to the sign-in page with the event as `next`, and says a code and a link will be emailed, either of which signs in.
- Locally, `GB_EMAIL_LOG_ONLY=true` writes messages, sign-in links and codes included, to the log instead. The app refuses it wherever it looks deployed (secure cookies or an HTTPS app URL), and refuses to start with neither a Resend key nor log-only.

## Requests from the browser

- **CSRF:** every unsafe request (POST, PATCH, PUT, DELETE) must send the `X-Glassbowl-Client` header (any value). Cross-site forms can't set it. The payment webhook is the one exception: the provider can't send the header, and it doesn't use a cookie.
- **CORS** allows only the web app's exact origin, from `GB_APP_URL`, with credentials, never a wildcard. `GB_APP_EXTRA_CORS_ORIGINS` (a JSON list) adds more for local development. `glassbowl.app` and `api.glassbowl.app` are the same site, so the SameSite=Lax cookie works; preview deployments on `pages.dev` are cross-site, so sign-in doesn't work there.
- **Content Security Policy:** the web app's (`web/public/_headers`) allows only the API's origin and drand's relays besides itself.

## Tenancy and roles

- **Tenancy:** the event repository is built for one account, and every query joins on that account's memberships. Another tenant's event reads as not found (404), and writes change nothing.
- **Roles:** each event has one **owner** and up to 3 **operators** on paid plans, invited ones who haven't signed in yet included. Operators run the event with the owner: they configure rounds, upload and lock the list, draw, redraw and void. The event's details (date, time zone, retention), its people, its plan, its logo and deleting its private columns stay the owner's. One module (`services/permissions.py`) says which role may do what; services check it before acting, so routes never decide. Records of these changes name the account that made them (`by`, an account ID, never an email): `round.configured`, `entries.imported`, `entries.frozen`, `draw.redraw` and `draw.void`.

| Action | Owner | Operator |
|---|---|---|
| Edit the event's details (name, date, time zone, organiser, retention) | ✓ | |
| Delete the list's private columns now | ✓ | |
| Invite and remove operators, buy a pass, upload a logo | ✓ | |
| Add rounds, change a round that hasn't started | ✓ | ✓ |
| Upload or replace the list, choose its columns, download the ID list | ✓ | ✓ |
| Lock (freeze) the list | ✓ | ✓ |
| Draw a batch, redraw a winner | ✓ | ✓ |
| Void a batch or round | ✓ | ✓ |
| Watch the stream, read rounds | ✓ | ✓ |

- **Members** (`GET /events/{id}/members`): each with `email`, `role`, `signed_in` (whether they have used a sign-in link yet, from `verified_at`) and `invite_email_failed`. Inviting a fourth operator is 402 `plan_limit_exceeded` (`limit: "operators"`, `allowed: 3`).
- **Removing an operator** (`DELETE /events/{id}/operators/{account_id}`) deletes the membership and logs `member.removed` (`{account, role, by}`, account IDs only, like `member.added`) in the same transaction. Access ends at once: removing takes the event's lock, so a draw or redraw of theirs already waiting for it finds them gone; the account's next request for the event is 404, and its open console stream ends after the `member.removed` record, so the browser's reconnect gets 404 too. The owner can't be removed. The removed operator gets no email; the invite told them the owner could do this. An open console tells them in the app instead, within one reconnect: "You're no longer on {event}", saying the owner removed them or the event was closed, and asking the owner (by address, read when the console opened) if that's a mistake.

## Deleting an account

`DELETE /me` with `{"confirm": "<the account's email>"}` (422 if it doesn't match, ignoring case and spaces) deletes the signed-in account in one transaction and clears the session cookie (204):

- **Events it owns** stay as public records only. Their private columns are deleted, logging `entries.private_deleted` with `reason: "account deleted"`, and each operator is removed, logging `member.removed` (`by` is the deleted account's ID), and then the event's closure, `event.closed` (`{by, reason: "account deleted"}`), as its last record, whether or not anything was drawn. The public record, the bundle and the audit page keep working; nobody can open the event in the app any more. An operator removed this way who never signed in and is on no other event is deleted too, with their sign-in links: they were only ever invited.
- **Events it operates** log its leaving (`member.removed`, `by` its own ID), which ends any stream of the event it had open.
- **Its sign-in links, sessions and memberships** are deleted, then the account.
- **Locking:** the account's row is locked first, then each event, the order a freeze takes them, so the two never deadlock. A freeze locks the event owner's row, also when an operator freezes, because Free's live events are counted per owner. A sign-in takes the account's lock before it uses its link, so one completed while the account is being deleted finds its link gone and says so, rather than failing. Every change to an event checks the caller's role again once it holds the event's lock (`EventService.authorize_locked` / `lock_for`), so a request that was waiting can't write to an event whose owner has just gone, or as an operator just removed.
- The audit log can't change, and it holds account IDs, never emails, so nothing in it names the person afterwards. Payments stay, for accounting; they hold Polar order IDs and amounts, not who paid.
- **The record afterwards:** an event with no owner is closed (`closed` in the public view, worked out from that state); `event.closed` puts the closure on the record (`released`). Its public record says the organiser closed it, so no more draws will happen, and that every draw on it still checks; it drops "updated after every batch", a round part drawn says it stopped, rounds not drawn say they won't be, and a list never locked in says nothing will be drawn. Closed before any batch was locked in, it says nothing will be drawn and shows no headline numbers or check panel, as there are no draws to check. Batches already locked in still resolve, as the resolver needs no member. In a round with live view off, results are published only when the round ends, and a closed event's unfinished round never ends, so `event.closed` ends the wait instead: what such a round held back is published at the closure, all together, and any batch revealed after it is published at once, as with live view on. The bundle then runs to the closure, so every draw on the event can be checked. Events closed before `event.closed` existed have no such record (it isn't backfilled), so their batches locked in stay held back for good: the record says so ("stopped: the organiser closed this event; drawn batches aren't published"), shows those batches as locked in without a countdown or a live link, and doesn't poll faster for them. The entry list shows the deletion of its columns with its date.
- Signing in again with the same address makes a new, empty account. In the web app it's the account menu's **Delete account**, confirmed by typing the address (focus starts in that field). The dialog lists the events the account owns and warns about each one locked in but not fully drawn: after this, it never can be. Afterwards home confirms the account is deleted, once (navigation state, cleared at once, so a reload doesn't show it again).

## Free-tier abuse limits

Each limit is set by an environment variable (see [Configuration](../operations/configuration.md)), so changing one takes a restart, not a new build. Over a limit the API answers 429 with `details.retry_after` and a `Retry-After` header, both in seconds.

| Variable | Default | Limits | Over it |
|---|---|---|---|
| `GB_LIMITS_FREE_EVENTS_PER_MONTH` | `10/30d` | Events still on the free plan that one account started in any window. Every new event starts free, so this caps creating events too; one since put on a paid plan stops counting, and a refund back to Free counts it again. Checked under the account's row lock, so two at once can't both slip under. | 429 `free_event_cap` |
| `GB_LIMITS_SIGN_IN_PER_EMAIL` | `5/15m` | Links sent to one inbox (`+tags` ignored). | Still 202, but nothing more is sent: nobody can flood an inbox, and its owner can use the links already there. |
| `GB_LIMITS_SIGN_IN_PER_IP` | `30/h` | Links asked for from one address (an IPv6 /64 counts as one). | 429 `rate_limited` |
| `GB_LIMITS_SIGN_IN_OVERALL` | `90/d` | Every link sent, kept under Resend's free daily quota so other email still goes out. Raise it with the Resend plan. | 429 `rate_limited` |
| `GB_LIMITS_SIGN_IN_CODES_PER_IP` | `30/h` | Sign-in codes tried from one address, right or wrong, against guessing across many inboxes. Each code also has its own 5 tries, counted in the database. | 429 `rate_limited` |
| `GB_LIMITS_IMPORTS_PER_ACCOUNT` | `60/h` | List uploads (inspect, import, paste), counted once the upload has arrived. The body-size cap limits the bandwidth. | 429 `rate_limited` |

The sign-in limits answer the same for every address, so neither reveals who has an account. Trying a code says only whether the address has a live code, which anyone can give any address by asking for one, so that doesn't reveal it either.

The limits count in memory, never in Postgres: no query per request, and nothing for Neon to bill. Each limiter holds at most 50,000 keys and refuses new ones while full of active ones, so memory stays bounded. That holds for one process on one instance; the counts start again when it restarts or wakes from sleep.

### The client's address

It comes from the most trusted source that gives a valid one:

1. `GB_PROXY_CLIENT_IP_HEADER` (`CF-Connecting-IP`), only on requests carrying `GB_PROXY_EDGE_SECRET` in `X-Glassbowl-Edge`;
2. else the last `X-Forwarded-For` entry, when `GB_PROXY_TRUST_FORWARDED_FOR=true` (the entry Render's proxy adds);
3. else the connection's address.

In production, set all three and add a Cloudflare Transform Rule that sets `X-Glassbowl-Edge` to the secret. Without the secret, anyone reaching the Render address directly could pick their own address with the header.

## Errors

Services raise domain errors; one module maps them to HTTP status codes, and nowhere else does. Every error body is:

```json
{"error": {"code": "plan_limit_exceeded", "message": "…", "details": {}}}
```
