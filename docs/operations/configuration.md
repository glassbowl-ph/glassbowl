# Configuration

The API reads its settings from the environment, or from a `.env` file in the working directory. Settings come in groups, and each variable is `GB_` plus its group and field: `GB_EMAIL_RESEND_API_KEY` is `settings.email.resend_api_key` in code. [`.env.example`](../../.env.example) lists every setting by group, and `server/src/glassbowl_server/config.py` documents each one.

Related: [Development](../code/development.md) · [Deployment](deployment.md) · [Accounts and security](../product/accounts-and-security.md)

## Formats

- **Durations** are ISO 8601: `PT15M` is 15 minutes, `P30D` 30 days.
- **Rates** are `count/period`, with units `s`, `m`, `h` and `d`: `5/15m`, `30/h`, `90/d`.
- **Lists** are JSON: `["http://127.0.0.1:5173"]`.
- **Booleans:** `true` or `false`.

Changing a setting takes a restart with the new value, not a new build.

Every setting starts with `GB_`, so variables other tools set (`DATABASE_URL`, Polar's `POLAR_ACCESS_TOKEN`, `EMAIL`) never reach the app. Names outside the groups (`POSTGRES_USER`, `LOCAL_APP_LOGIN`, `TEST_*`) aren't settings.

## Settings

Only `GB_DATABASE_URL` is required. The production column says what a deployment needs that differs from the default.

### `GB_DATABASE_*`: Postgres

| Variable | Default | Production |
|---|---|---|
| `GB_DATABASE_URL` | (required) | Neon's pooled endpoint, as a login in the `glassbowl_app` role (`postgresql+asyncpg://…?ssl=require`) |
| `GB_DATABASE_MIGRATION_URL` | `GB_DATABASE_URL` | Neon's direct endpoint, as the schema owner |
| `GB_DATABASE_LISTEN_URL` | `GB_DATABASE_URL` | Neon's direct endpoint: `LISTEN` needs a session-level connection, which the pooler doesn't give |

### `GB_APP_*`: the web app

| Variable | Default | Production |
|---|---|---|
| `GB_APP_URL` | `http://localhost:5173` | `https://glassbowl.app`. Sign-in links point at it, and it's the one origin CORS allows. |
| `GB_APP_EXTRA_CORS_ORIGINS` | `[]` | Leave empty |

### `GB_AUTH_*`: sign-in and sessions

| Variable | Default | Production |
|---|---|---|
| `GB_AUTH_SECURE_COOKIES` | `true` | Keep `true`. Set `false` only for local HTTP. |
| `GB_AUTH_SIGN_IN_LINK_LIFETIME` | `PT15M` | How long a sign-in email's link and code work |
| `GB_AUTH_SESSION_LIFETIME` | `P30D` | |
| `GB_AUTH_SIGN_IN_CODE_KEY` | none (a fixed development key locally) | Required: a random secret (`openssl rand -base64 32`) that stored sign-in codes are keyed with (HMAC-SHA256), so a database read alone can't recover them. The app refuses to start without it when it looks deployed (HTTPS cookies or an HTTPS app URL). Changing it makes codes already emailed stop working; links keep working. |

### `GB_EMAIL_*`: outgoing email

| Variable | Default | Production |
|---|---|---|
| `GB_EMAIL_RESEND_API_KEY` | none | A Resend key with sending access only (`re_…`) |
| `GB_EMAIL_SENDER` | `Glassbowl <noreply@mail.glassbowl.app>` | |
| `GB_EMAIL_LOG_ONLY` | `false` | Must stay `false`: refused wherever the app looks deployed |

### `GB_DRAWS_*`: commitments, beacons and the resolver

| Variable | Default | Meaning |
|---|---|---|
| `GB_DRAWS_BEACON_LEAD` | `PT10S` | How far ahead a commitment's drand round is |
| `GB_DRAWS_BEACON_MIN_LEAD` | `PT3S` | The least lead left when the commitment is logged; must be at least two drand periods (6 s) below the lead |
| `GB_DRAWS_BEACON_UNAVAILABLE_AFTER` | `PT2M` | How long a due batch waits for drand before it's voided |
| `GB_DRAWS_RESOLVER_INTERVAL` | `PT1S` | Retry interval while a due batch waits for its beacon |
| `GB_DRAWS_RESOLVER_ENABLED` | `true` | Tests turn it off and call the resolver themselves |
| `GB_DRAWS_FIXTURE_BEACONS` | `false` | Draw against made-up beacons instead of drand. Local only, and refused wherever the app looks deployed. |

### `GB_LIVE_*`, `GB_RETENTION_*`

| Variable | Default | Meaning |
|---|---|---|
| `GB_LIVE_VERSION_CACHE_TTL` | `PT1S` | How long each event's public version is held in memory |
| `GB_RETENTION_SWEEP_EVERY` | `PT1H` | How often, at most, the retention sweep runs (only when a request uses the database) |
| `GB_RETENTION_ENABLED` | `true` | Runs the sweep: private columns due for deletion, and used or expired sign-in links and expired sessions. Tests turn it off and call the sweep themselves |

### `GB_POLAR_*`: Event Pass checkout

Polar is the merchant of record. Without the token and the product, checkout answers 503 `payments_unavailable`; without the secret, so does the webhook. Sandbox and production each have their own token, product and secret.

| Variable | Default | Production |
|---|---|---|
| `GB_POLAR_ACCESS_TOKEN` | none | An organization access token (`polar_oat_…`) with the `checkouts:write` and `orders:read` scopes |
| `GB_POLAR_EVENT_PASS_PRODUCT` | none | The Event Pass product's ID (a UUID): one-time, $9 |
| `GB_POLAR_WEBHOOK_SECRET` | none | The webhook endpoint's signing secret (`whsec_…`) |
| `GB_POLAR_SERVER` | `sandbox` | `production` |

### `GB_LIMITS_*`: free-tier abuse limits

| Variable | Default |
|---|---|
| `GB_LIMITS_FREE_EVENTS_PER_MONTH` | `10/30d` |
| `GB_LIMITS_SIGN_IN_PER_EMAIL` | `5/15m` |
| `GB_LIMITS_SIGN_IN_PER_IP` | `30/h` |
| `GB_LIMITS_SIGN_IN_OVERALL` | `90/d` |
| `GB_LIMITS_SIGN_IN_CODES_PER_IP` | `30/h` |
| `GB_LIMITS_IMPORTS_PER_ACCOUNT` | `60/h` |

What each one limits: [Accounts and security](../product/accounts-and-security.md#free-tier-abuse-limits).

### `GB_PROXY_*`: the client's address

| Variable | Default | Production |
|---|---|---|
| `GB_PROXY_TRUST_FORWARDED_FOR` | `false` | `true` (Render's proxy adds the last `X-Forwarded-For` entry) |
| `GB_PROXY_CLIENT_IP_HEADER` | none | `CF-Connecting-IP` |
| `GB_PROXY_EDGE_SECRET` | none | A random secret, which a Cloudflare Transform Rule sends as `X-Glassbowl-Edge` |

## Local-only variables

These aren't API settings; Docker, `just` and the tests read them.

| Variable | Read by | Meaning |
|---|---|---|
| `POSTGRES_USER` | Docker Compose | The local database's owner role |
| `LOCAL_APP_LOGIN` | Docker Compose, `just db-up` | The app's local login, created as a member of `glassbowl_app` |
| `TEST_DATABASE_URL` | Server tests | The test database, as the owner. Without it, database tests are skipped. |
| `TEST_APP_LOGIN` | Server tests | The restricted login the tests connect as |
| `TEST_REQUIRE_DB` | Server tests | Fail instead of skipping when the test database is missing (`just test-server` and CI set it) |

The web app has its own build-time settings in `web/.env.development` and `web/.env.production` (`VITE_API_URL`), which hold public URLs only.

## Adding a setting

1. Add the field to its group's model in `config.py`, with a docstring saying what it does and when to change it. A new group is a new model and a new field on `Settings`.
2. Add it to `.env.example` under its group, commented out with its default.
3. Add it to the table above.
4. In tests, pass whole groups to `local_settings` (`server/tests/app_settings.py`), which pins every group so `.env` never leaks in.
