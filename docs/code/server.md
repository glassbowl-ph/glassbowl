# Server

The API is a FastAPI app over Postgres (`server/src/glassbowl_server`): SQLAlchemy 2 async with asyncpg, Alembic migrations in `server/migrations/`. This page maps the code and lists the routes; the behaviour behind them is in the feature pages.

Related: [Architecture](architecture.md) · [Conventions](conventions.md) · [Configuration](../operations/configuration.md) · [Testing](testing.md)

## Layers

```mermaid
flowchart TD
    R["api/: routes<br/>HTTP in and out, no decisions"] --> S["services/: use cases<br/>permissions, rules, transactions"]
    S --> Repo["repositories/: queries<br/>one account's view of the data"]
    S --> Domain["domain<br/>rules/, draws/, entries/, audit/, live/"]
    Repo --> DB[(Postgres)]
    S --> Ext["adapters<br/>integrations/, draws/beacons.py"]
```

- **Routes** (`api/`) parse requests, call one service method and shape the response. Dependencies (session, signed-in account, services, rate limits) are built in `api/deps.py`.
- **Services** (`services/`) do one use case each: check the caller's role (`services/permissions.py`; a change checks it again under the event's lock, `EventService.authorize_locked`), apply the rules, append to the audit log and commit.
- **Repositories** (`repositories/`) hold the SQL. `EventRepository` is built for one account and joins every query on its memberships, which is what keeps tenants apart. `event_rows.py` holds the unscoped event-row lock that serialises draws and audit appends.
- **Rules** (`rules/`) are pure functions the services apply; **integrations** (`integrations/`) wrap outside services behind small interfaces that tests replace with fakes.
- **Errors:** services raise the domain errors in `errors.py`, and `STATUS_CODES` there is the only place they become HTTP status codes. Anything else is a bug: `report_unexpected_errors` logs it with a short reference (`7f3a-21c0`) and answers 500 `internal_error` with `details.reference`, which the app shows for support.

## Code map

| Path | Holds |
|---|---|
| `app.py` | The application factory: settings, engine, the email sender, beacon source and payment gateway (each injectable for tests), the resolver and the CPU worker in the lifespan. |
| `config.py` | Settings, in groups ([Configuration](../operations/configuration.md)). |
| `errors.py` | Domain errors and their HTTP status codes. |
| `models.py` | The tables. Migrations must match them. |
| `db.py`, `clock.py` | Engine and sessions (a session that uses the database may start the retention sweep); the current time behind a type tests can move. |
| `cpu.py` | Off-loop CPU work: the worker process for parsing and hashing uploads, a thread for replays (the Rust engine releases the GIL). |
| `rate_limits.py` | In-memory sliding-window limiters and how a client is keyed (IP, IPv6 /64, inbox). |
| `api/` | Routes by area, `deps.py` (dependencies), and the HTTP guards: `csrf.py` (the client header on unsafe requests), `cors.py` (the app's exact origin), `body_limit.py` (a size cap checked before anything reads the body), `cache_control.py` (`no-store` on every response that sets no `Cache-Control` of its own), `memory_log.py` (a memory line in the log after every request that changes something, from `memory.py`), and `health.py` (`GET /health`). |
| `services/` | One service per area: auth, events, entries, draws, live, bundle, plans, payments, logos, retention; and `permissions.py`. |
| `repositories/` | Queries, by table or area; `event_rows.py` for the event-row lock. |
| `rules/` | Pure business rules, no I/O: `plans.py` (what each plan allows), `retention.py` (when private columns fall due), `event_dates.py` (no event dated in the past), `rounds.py` (each round's winners fit its pool), `logos.py` (the PNG checks and the SVG allowlist). |
| `integrations/` | Adapters for outside services: `email.py` (Resend, or the log locally), `email_templates.py` (each email's HTML and plain text; the operator invite links to `/sign-in?next=/events/{id}`) and `payments.py` (Polar's SDK: checkout, order lookups and webhook signatures). |
| `audit/` | `chain.py`: the audit record format, its hash and `verify_chain`. |
| `draws/` | `log.py` (the draw log over the audit chain), `replays.py` (kept replays), `cold.py` (replaying a log, run in a CPU thread), `beacons.py` (drand, or made-up beacons locally), `resolver.py` (reveals due batches). |
| `entries/` | `parsing.py` (CSV, Excel, TXT and paste), `preparing.py` (reading an upload into entries, hashing them and the pool root, in the CPU worker). |
| `live/` | `broker.py` (`LISTEN`/`NOTIFY` fan-out for the console stream), `publication.py` (what's public when), `caches.py` (the version and result caches, single-flight). |

## Routes

Unsafe requests need the `X-Glassbowl-Client` header (except the payment webhook). "Owner" and "operator" are the caller's role on the event; "public" needs no account.

### Accounts

| Route | Who | Does |
|---|---|---|
| `POST /auth/sign-in` | anyone | Email a sign-in link and code (always 202) |
| `POST /auth/sign-in/complete` | anyone | Redeem a link, set the session cookie |
| `POST /auth/sign-in/code` | anyone | Sign in with `{email, code}` instead, as the link does |
| `POST /auth/sign-out` | signed in | End the session |
| `GET /me` | signed in | The signed-in account (`id`, `email`) and its live free events as an owner, `live_events`: `{"cap", "others": [{"name", "live_until"}]}`, worked out on request |
| `DELETE /me` | signed in | Delete the account, confirmed with `{"confirm": email}` (422 otherwise); events it owns lose their private columns and operators and stay as public records. 204, and the cookie is cleared |

### Events and lists

| Route | Who | Does |
|---|---|---|
| `POST /events`, `GET /events` | signed in | Create an event; list yours. Each event carries its `entry_count` and `round_count`, here and in `GET /events/{id}`, which also work out `finished` (every round has all its winners revealed) |
| `GET /events/{id}`, `PATCH /events/{id}` | member; owner | Read; update details. An event can't be dated before today in its time zone (UTC without one): setting such a date, here or in `POST /events`, is 422 `event_date_past`, with the message in `details.fields.date`. An event whose stored date has since passed keeps it and can still change its other details (`rules/event_dates.py`). For the owner of a free event not yet locked, these and `POST /events` carry `live_events` (Free's live events: the cap, the owner's other live ones, and until when this one would be live; see [Plans and payments](../product/plans-and-payments.md)). `GET /events/{id}` alone also carries `pass_checkout`, `{"status": "open" \| "paid"}` while a free, unlocked event's Event Pass checkout is pending, from Polar through an in-memory cache (`CheckoutStatusCache`: 30 seconds for an answer, 20 for a failure; a checkout over a day past its expiry isn't asked about), or `null` |
| `GET /events/{id}/members` | member | Owner and operators |
| `POST /events/{id}/operators` | owner | Invite an operator (paid plans, up to 3) |
| `POST /events/{id}/operators/{account_id}/invite` | owner | Send an operator's invite email again, after it failed or while the invite is unused (409 once they've signed in) |
| `DELETE /events/{id}/operators/{account_id}` | owner | Remove an operator: 204, or 404 if that account isn't one. Logs `member.removed` |
| `GET /events/{id}/audit/head` | member | The latest audit `seq` and hash |
| `POST /events/{id}/entries/inspect` | owner, operator | An upload's sheets, columns and first rows |
| `POST /events/{id}/entries/import`, `…/paste` | owner, operator | Import a file, or pasted lines |
| `GET /events/{id}/entries` | member | The list, with each entry's private hash |
| `GET /events/{id}/entries/export.csv` | owner, operator | The ID-to-row export |
| `POST /events/{id}/entries/freeze` | owner, operator | Lock the list in (counting the owner's live free events, whoever locks). 422 `round_too_large` while a round asks for more winners than its pool, with `details {round, winners, maximum}` (`rules/rounds.py`) |
| `DELETE /events/{id}/entries/private` | owner | Delete the list's private columns now: `{entries}`, or 409 if already deleted or there's no list. Logs `entries.private_deleted` |
| `PUT /events/{id}/logo`, `DELETE /events/{id}/logo` | owner | Organiser logo (paid plans) |
| `POST /events/{id}/checkout` | owner | Start an Event Pass checkout |
| `POST /polar/webhook` | Polar | Payment events (signed) |

### Rounds and draws

| Route | Who | Does |
|---|---|---|
| `GET /events/{id}/rounds`, `POST /events/{id}/rounds` | member; owner, operator | List rounds; add one. Once the list is frozen, 422 `round_too_large` if the round, or a later one whose pool it shrinks, asks for more winners than it can draw (`details {round, winners, maximum}`, plus `fields.winners` for the round saved); a round too large before the change doesn't count |
| `GET /events/{id}/rounds/{n}`, `PUT /events/{id}/rounds/{n}` | member; owner, operator | Read a round with its batches; change its settings before the first batch (422 `round_too_large` as for adding) |
| `GET /events/{id}/draw-check` | member | The pre-draw check's server side: can the server reach drand right now |
| `POST /events/{id}/rounds/{n}/batches` | owner, operator | Commit the next batch; with `{"batch": k}`, 409 `batch_already_drawn` unless k is the next batch. A round's first batch is 422 `round_too_large` if its winners are more than its pool (an event frozen before the freeze checked rounds; `rules/rounds.py` `check_first_batch`). An engine refusal is 409 `draw_rule` with its code in `details.rule`: a pool too small for the batch says so in a sentence ("Round 1 has too few entries left to draw: only 4 can win, and the next batch needs 5.", plus "Void batch N to put its entries back." when the latest batch's redraws took them), others give the engine's sentence |
| `GET /events/{id}/rounds/{n}/batches/{b}/winners.csv` | owner, operator | A revealed batch's winners as CSV; 409 if voided or not revealed |
| `POST /events/{id}/rounds/{n}/batches/{b}/redraws` | owner, operator | Redraw one winner |
| `POST /events/{id}/rounds/{n}/batches/{b}/void` | owner, operator | Void the latest batch |
| `POST /events/{id}/rounds/{n}/void` | owner, operator | Void the latest round |
| `GET /events/{id}/stream` | member | Server-Sent Events: every audit record as it's committed |

### Public

| Route | Does |
|---|---|
| `GET /public/events/{id}` | The event's public view (name, logo or badge; `privateDeleted`: when and why the frozen list's names were deleted early; `closed`: it has no owner; `released`: its closure is logged as `event.closed`, so its live-off rounds hold nothing back). Worked out per request, never on a timer, and cached for 60 s (`max-age=60`), so a deletion shows within a minute |
| `GET /public/events/{id}/entries` | The frozen list's IDs and hashes, never names (immutable) |
| `GET /public/events/{id}/version` | The current version (ETag, 304) |
| `GET /public/events/{id}/versions/{v}` | That version's index (immutable) |
| `GET /public/events/{id}/results/{seq}` | A batch as of audit record `seq` (immutable) |
| `GET /public/events/{id}/bundle` | Redirect to the newest audit bundle |
| `GET /public/events/{id}/bundles/{upto}` | The audit bundle up to `upto` (immutable) |
| `GET`, `HEAD /public/events/{id}/logo/{sha256}` | The organiser's logo (immutable); HEAD answers with the same headers |
| `GET`, `HEAD /health` | Whether the API is up; never touches Postgres |
| `GET /health/database` | Whether the API can query Postgres (wakes Neon) |

## Feature pages

- [How a draw works](../product/draws.md): commits, the resolver, redraws, voids.
- [Verification](../product/verification.md): the audit log and the bundle.
- [Live updates](../product/live-updates.md): the stream, the public views and their caching.
- [Entry lists](../product/entry-lists.md): imports, the freeze, retention, large lists.
- [Plans and payments](../product/plans-and-payments.md): plans, checkout, the webhook, logos.
- [Accounts and security](../product/accounts-and-security.md): sign-in, CSRF and CORS, tenancy, roles, abuse limits.
