# Deployment

Glassbowl runs on free tiers, so the only fixed cost is the domain `glassbowl.app`. It has been live since 19 December 2026 (`glassbowl.app` and `api.glassbowl.app`); [#28](https://github.com/glassbowl-ph/glassbowl/issues/28) tracks the measurements on the free tiers. This page describes the setup, what it asks of the code, and the steps to bring it up.

Related: [Architecture](architecture.md) · [Configuration](configuration.md) · [Live updates](live-updates.md)

## Topology

```mermaid
flowchart LR
    subgraph Cloudflare
        DNS[DNS and proxy]
        Pages[Pages: glassbowl.app]
        Worker[Worker cron: ping /health every 10 min]
    end
    Browser[Browsers: organiser, operator, projector, phones] --> DNS
    DNS --> Pages
    DNS --> API[Render free web service, Frankfurt: api.glassbowl.app]
    Worker --> API
    API --> Neon[(Neon Free Postgres, Frankfurt)]
    API --> Resend[Resend: mail.glassbowl.app]
    API --> drand[drand quicknet relays]
    API --> Pay[Polar, merchant of record: hosted checkout and webhook]
    Browser -. Verify fetches beacons .-> drand
```

| Piece | Service | Notes |
|---|---|---|
| API | Render free web service, Frankfurt, `api.glassbowl.app` | The container in `server/Dockerfile`, built in two stages: the first compiles the draw engine's wheel on `rust:` (the version `rust-toolchain.toml` pins) and only the wheel reaches the image. It migrates at start (no pre-deploy step on the free plan), then serves the API and the in-process batch resolver. Its access log is off (`--no-access-log`), so Render's logs hold no visitors' IP addresses (see the privacy notice at `/privacy`). 512 MB RAM, no shell, may restart at any time. Sleeps after 15 minutes without traffic and takes about a minute to wake. |
| Keep-alive | Cloudflare Worker cron (`*/10 * * * *`), `deploy/keepalive/` | Pings `/health`, using about 720–744 of the 750 free instance hours a month, so the API is the only free service kept warm. |
| Database | Neon Free, AWS Frankfurt | 100 compute-hours a month, compute that sleeps after 5 minutes idle, 6-hour point-in-time restore. The app uses the pooled endpoint; migrations and `LISTEN` use the direct one. asyncpg URLs need `ssl=require` and no `channel_binding`. |
| Web app | Cloudflare Pages, `glassbowl.app` | Built from `web/` by CI and uploaded by GitHub Actions once CI passes; CI builds the audit page's verifier (the Rust core as WebAssembly, `just wasm`) first, then installs only the web app's packages. The build pre-renders the public pages as HTML files and writes `sitemap.xml` and `llms.txt`; `_redirects` serves the home page at `/` (see [Web app](web.md#search-engines-link-previews-and-agents)). `www` redirects to the apex with a Cloudflare rule. |
| DNS, proxy, cache | Cloudflare | TLS mode Full. Caches the immutable public results and bundles. |
| Email | Resend, from `mail.glassbowl.app` | SPF and DKIM records unproxied in Cloudflare DNS, plus a DMARC record. Free plan: 100 emails a day. |
| Inbound mail | Cloudflare Email Routing | `hello@glassbowl.app` for help, such as a payment that's slow to arrive. |

## What the free tiers ask of the code

- **Nothing on a timer may query Postgres while idle**, or Neon never sleeps and the compute budget runs out. The resolver polls only while batches are pending, the retention sweep runs only on requests that already use the database, the SSE `LISTEN` connection is open only while a console is connected, and rate limits count in memory. `/health` (GET and HEAD) answers without touching Postgres and is never cached; `/health/database` checks Postgres on demand, and nothing pings it on a schedule.
- **The API may restart at any time**, mid-draw included: the resolver is idempotent and resumes pending batches on boot, and SSE clients reconnect.
- **Cold starts** of about a minute: the web app shows "Waking up the server…" until `/health` answers, and payment webhooks are retried by Polar and handled idempotently.

## Deploying

- **API:** Render deploys each commit to `main` once its GitHub checks (CI) pass (`autoDeployTrigger: checksPass` in `render.yaml`), so a commit that fails them never ships. Its `buildFilter` deploys only commits that change what the image is built from (`server/`, the two Python packages, the Rust core and `crates/glassbowl-py`, `Cargo.toml`, `Cargo.lock`, `.cargo/`, `pyproject.toml`, `uv.lock`, `.dockerignore`; tests and markdown aside), so a docs or web-only merge doesn't restart the API. A change to `render.yaml`, a manual deploy or a settings change always deploys. The image migrates, then serves.
- **Web app:** GitHub Actions deploys CI's checked build to Cloudflare Pages once CI passes: `main` to production, pull requests as previews (which can't sign in: `*.pages.dev` is cross-site to the API). Every push to `main` redeploys production, since CI builds everything on `main`; a pull request that doesn't touch the web app gets no preview. See [Deploying the web app](#deploying-the-web-app) below.
- **Keep-alive Worker:** deployed by hand with Wrangler when `deploy/keepalive/` changes.

## Production setup, once

In this order. Each service's DNS records go into Cloudflare as it asks for them.

1. **Neon.** Create the project in AWS Europe (Frankfurt). Before the first deploy, create the app's role and its login as the owner, so the first deploy's migrations grant to it and the app can connect at once (migration 0003 creates the role only if it's missing):
   ```sql
   CREATE ROLE glassbowl_app NOLOGIN;
   CREATE ROLE <name> LOGIN PASSWORD '…' IN ROLE glassbowl_app;
   ```
   Not yet checked: that Neon lets the owner create roles this way. URLs use the asyncpg form, `postgresql+asyncpg://…?ssl=require`, without `channel_binding`:
   - `GB_DATABASE_URL`: the app login, **pooled** endpoint.
   - `GB_DATABASE_MIGRATION_URL`: the owner, **direct** endpoint.
   - `GB_DATABASE_LISTEN_URL`: the app login, **direct** endpoint (`LISTEN` needs a session connection).
2. **Render.** New → Blueprint on this repository: `render.yaml` describes the free Docker web service in Frankfurt with `/health` as its health check. Fill in the values it asks for: the three database URLs, `GB_EMAIL_RESEND_API_KEY` (a production sending-only key for `mail.glassbowl.app`) and the `GB_POLAR_*` settings (see [Configuration](configuration.md)). Render generates `GB_PROXY_EDGE_SECRET` and `GB_AUTH_SIGN_IN_CODE_KEY` (on a service created before the code key was added to `render.yaml`, add `GB_AUTH_SIGN_IN_CODE_KEY` by hand, a random secret from `openssl rand -base64 32`: the API refuses to start without it). The first deploy migrates the database. Check that the service is connected to GitHub so it sees CI's checks: `render.yaml` deploys only once they pass.
3. **Custom domain.** Add `api.glassbowl.app` on Render and its CNAME in Cloudflare, **unproxied** until Render has issued the certificate, then proxied. TLS mode Full; no AAAA records (Render has no IPv6).
4. **Cloudflare rules** for `api.glassbowl.app`:
   - A **Transform Rule** that sets the request header `X-Glassbowl-Edge` to Render's `GB_PROXY_EDGE_SECRET`, so the API trusts `CF-Connecting-IP` only from Cloudflare.
   - A **Cache Rule**: URI path starts with `/public/` → eligible for cache, edge TTL from the origin's `Cache-Control`. The immutable results, versions, entry lists, bundles and logos say `max-age=31536000, immutable`; the version endpoint says `no-cache` and the event summary `max-age=60`. `/health` and everything per user stay uncached: any response that doesn't set its own `Cache-Control` gets `no-store` (`api/cache_control.py`), since Cloudflare caches some paths by extension whatever the cookie, the `.csv` exports among them. This is safe because `/public/` answers `Access-Control-Allow-Origin: *` to every origin (`api/cors.py`): Cloudflare's cache ignores `Vary: Origin`, so a header that echoed the caller's origin would be served to everyone.
   - A **rate-limiting rule** on `/public/*/bundles/*`, backing up the server's own bundle limits.
5. **Cloudflare Pages.** Create the project `glassbowl` with production branch `main`; GitHub Actions uploads the builds ([Deploying the web app](#deploying-the-web-app)), so Pages builds nothing itself. Add the secrets `CLOUDFLARE_API_TOKEN` (Account → Cloudflare Pages: Edit) and `CLOUDFLARE_ACCOUNT_ID` to the GitHub repository. The build reads `VITE_API_URL` from `web/.env.production`. Custom domain `glassbowl.app`, and a redirect rule from `www`.
6. **Keep-alive Worker.** `cd deploy/keepalive && npx wrangler login && npx wrangler deploy`. Its logs should show `ping 200` every 10 minutes.
7. **Resend and Polar:** create the `mail.glassbowl.app` sending domain in Resend's **EU region (Ireland)** and verify it, with open and click tracking off (the privacy notice at `/privacy` lists Resend in the EU and promises no tracking). Polar's production product and webhook at `https://api.glassbowl.app/polar/webhook` ([Plans and payments](plans-and-payments.md)).
   - In Cloudflare, keep **Bot Fight Mode** off, so `glassbowl_session` stays the only cookie. If bot protection is ever turned on, Cloudflare sets `__cf_bm`, which the privacy notice also covers.

## Checks after deploying

The web app: `curl -s https://glassbowl.app/` and `/pricing` return the page's content and its own `<title>` (the home page through the `_redirects` rewrite), `curl -s https://glassbowl.app/events` returns the shell with `noindex`, `/robots.txt`, `/sitemap.xml` and `/llms.txt` are served, and a link preview (e.g. opengraph.xyz) shows the image and title for the home and pricing pages. Submit the sitemap in Google Search Console once the domain is verified there.

From #28: a sign-in link from production reaches an inbox and signs in; Neon shows compute suspended while the app is idle (record a week's CU-hours); memory stays within 512 MB during a draw; a load test of 500 simulated phones polling the version endpoint every 2 s; whether Cloudflare honours a 1 s `s-maxage`; a 3,000-entry import and a 50-batch round on the free instance; the database cost and peak connections of a large event day.

## Measuring on the free tier

The checks above that need numbers have scripts in `deploy/measure/` (`glassbowl_measure`). Each takes `--base-url` (default `https://api.glassbowl.app`), so it can be tried first against a local `just serve-fixture` (`--base-url http://localhost:8000`). Each prints a markdown table to paste into #28. Wake the API first (`curl https://api.glassbowl.app/health`): a sleeping instance takes about a minute to answer.

- **Poll load test:** `just measure-poll --event <id>`. It simulates 500 phones (`--phones`) polling the event's version endpoint every 2 s (`--interval`) for 5 minutes (`--minutes`), each starting at a random point within the first interval. Like the live view, each phone sends `If-None-Match` with its last ETag, so most answers are 304. At most 200 requests are in flight at once (`--concurrency`). It reports requests, errors by status and latency p50/p95/p99/max, per minute and overall, then the requested load against the requests actually sent. If the client sent noticeably fewer than asked, whatever the cause (a slow client, slow answers, timeouts), it warns: the load was lighter than asked, so run it from a faster machine or connection. It is harsher than real phones: it polls at a fixed rate with no backoff, and doesn't fetch the index or results when the version moves, whereas the live view (`web/src/public/usePublicState.ts`) schedules each poll after the last answer and backs off from 2 s to 15 s on errors. Use an event with a frozen list, such as the benchmark's. The live view itself polls every 1.5 s while a draw is active, so 2 s is slightly gentler.
- **Cache check:** `just measure-cache --event <id>`. It requests the version endpoint, the event summary, the immutable index and the latest immutable result twice each, 2 s apart. It reports `cf-cache-status`, `Age`, `Cache-Control` and any `s-maxage`. The immutable answers should be a `HIT` the second time. The version endpoint says `no-cache` and sends no `s-maxage`, so every poll reaches the API, and #28's 1 s `s-maxage` question applies only if the origin starts sending one.
- **Remote benchmark:** `just measure-benchmark` imports a 3,000-entry Excel list (`--entries`; the same generated people as `just benchmark`) and freezes it. It then draws a round of 50 batches of 10 (`--batches`) against real drand, waiting for each batch to be revealed and reading the round as the console does; the `round read` is the read that first shows the batch revealed. It times each step. If a run fails after the event exists, it prints `Event: <id>; rerun with --event <id>`. It signs in with your session: set `GB_MEASURE_SESSION` to the value of the `glassbowl_session` cookie from the browser's developer tools, signed in to the app. Use `read -rs GB_MEASURE_SESSION && export GB_MEASURE_SESSION` to keep it out of shell history. The scripts never take it as an argument and never print it.
  - **Comparing runs:** `--save local.json` keeps a run's timings, and `--compare local.json` prints them beside the next run's. For a like-for-like comparison, run it against a local `just serve`, then against production. `just benchmark` prints the in-process figures at 5,000 and 20,000 entries.
  - **Plan:** the run creates a real event, which counts against the account. 3,000 entries need an **Event Pass**, because Free allows 1,000 entries and one live free event at a time (an event stays live until the end of the day after its freeze). When the plan is too small, the script starts the Event Pass checkout and prints its link. It then waits up to 15 minutes (`--pass-wait`) for the payment webhook to change the plan. With `GB_POLAR_SERVER=sandbox`, a test card pays. With production Polar, it costs a real $9. No setting or API call lifts the plan without a payment, by design. `--event <id>` uses an empty event you have already paid for in the app instead, or one granted a plan (next item).
  - **Grant (owner only):** for sizes no plan sells, such as the 20,000-entry event day, `just measure-grant --event <id> --entries 20000` puts an empty, unfrozen event on a plan without a payment: the Event Pass up to 3,000 entries, a custom plan of exactly `--entries` above that (up to 20,000). It connects as the schema owner, from `GB_MEASURE_OWNER_DATABASE_URL`: Neon's direct connection string for the owner, pasted as the console gives it (`sslmode` and `channel_binding` are converted for asyncpg). Like the session, it's never an argument and never printed. It shows the event and its plan and asks before changing it (`--yes` skips the question). The change goes through the same service as the payment webhook, so a frozen event is refused and the event's public audit log records `plan.changed`. Then run `just measure-benchmark --event <id> --entries 20000`.
  - **Beacon waits:** the round's total includes about 10 s of beacon wait per batch, which is drand's time, not the server's. Read the `draw` and `round read` rows for the server's work, and `beacon wait: median` for the wait.
- **Replay check (read-only):** `just measure-replay` replays every frozen event's draws on both engines, the Rust core and the Python reference, before and after an engine change (#106). For each event it verifies the audit chain, compares the two engines' batches (or the code and event where both refuse the log) and checks each batch's commitment hash against the `commitmentHash` logged when it was drawn. It prints a table with event IDs cut to 8 characters, reads entry IDs and hashes only, and exits 1 on any difference. It connects from `GB_MEASURE_READONLY_DATABASE_URL` only (never an argument, never printed), opens every transaction read-only and refuses to run unless Postgres confirms it. Use the direct endpoint, not the pooler. Give it a role that can only read what the check needs, created once in Neon's SQL editor as the owner (no private columns or labels):
  ```sql
  CREATE ROLE glassbowl_readonly LOGIN PASSWORD '<a new password>';
  GRANT USAGE ON SCHEMA public TO glassbowl_readonly;
  GRANT SELECT (id, frozen_at) ON events TO glassbowl_readonly;
  GRANT SELECT (event_id, position, public_id, private_hash) ON entries TO glassbowl_readonly;
  GRANT SELECT ON audit_events TO glassbowl_readonly;
  ALTER ROLE glassbowl_readonly SET default_transaction_read_only = on;
  ```
  The last line makes every session of the role read-only, whichever endpoint it connects through: the setting the script asks for at connect didn't take effect on 22 Dec, and Neon's pooler may not pass such settings on. The script also makes its transaction read-only itself.

A 403 or 429 error with a `cf-mitigated` header comes from Cloudflare (a rule or bot protection), not from the server.

While the poll test and the benchmark run, read the providers' dashboards over the same window:

- **Render:** the free instance (0.15 CPU, 512 MB) shows no memory or CPU graphs; those are for paid plans. Memory comes from the log instead (the service → Logs): after every request that changes something (an import, the freeze, a draw) and after each reveal, the API logs a line such as `INFO glassbowl_server.memory: memory after POST /events/{event_id}/entries/import: container 230 MB (peak 310 MB); API peak 150 MB; worker peak 95 MB`. The container's figures are what the 512 MB limit counts (both processes and the page cache), from cgroup v2; the API and worker peaks are each process's own. Record the highest container peak during the import and the draw, and after a restart, when the first draw replays the event's log from scratch. The service's Events list shows any restart, an out-of-memory one included. CPU can't be measured on the free plan; the poll test's latency stands in for it.
- **Neon** (the project → Monitoring, and Billing for usage):
  - **CU-hours a week:** record a quiet week and the week with the benchmark; the free plan allows 100 compute-hours a month.
  - **Compute suspended while idle:** the compute shows Idle, and the graphs drop to zero, within minutes of the last request. If it never suspends, something is querying on a timer.
  - **Storage per event:** run `SELECT pg_size_pretty(pg_database_size(current_database()))` in the SQL editor before and after the benchmark; the difference is one 3,000-entry, 50-batch event. Repeat it for the 20,000-entry event.
  - **Peak connections:** the Connections graph during the poll test and the draw, pooled and direct.

Results for #28 (measured 19–21 December 2026):

| Measurement | Result |
|---|---|
| Poll test: phones, interval, minutes | 500 phones, 2 s, 60 minutes (21 Dec, during and after a 20,000-entry draw, from one client in Manila) |
| Poll test: requests, errors (by status) | 888,932 of 900,000 asked (99%); 0 errors; 844,589 × 304, 44,343 × 200 |
| Poll test: p50 / p95 / p99 / max | 147 ms / 268 ms / 515 ms / 9.2 s (one 5 s stall in minute 15, most likely the network) |
| Container memory peak during the poll test (from the log) | Not logged: the draw ran before the memory log line shipped (#97); no restart or out-of-memory event |
| Cache: immutable result's second try (`cf-cache-status`, `Age`) | `HIT`, `Age` 2–3 |
| Cache: version endpoint (`cf-cache-status`, `Cache-Control`) | `REVALIDATED`, `no-cache`: every poll reaches the API (no `s-maxage` sent, so the 1 s question is untested) |
| Benchmark: import 3,000 (Excel) | 2.82 s (20,000: 15.74 s) |
| Benchmark: freeze | 0.68 s (20,000: 2.21 s) |
| Benchmark: draw, first / median of the rest / slowest of the rest | 1.27 / 0.92 / 1.57 s (20,000: 4.10 / 1.06 / 1.70 s) |
| Benchmark: round read, first / median of the rest / slowest of the rest | 0.26 / 0.29 / 0.45 s (20,000: 0.28 / 0.30 / 0.47 s) |
| Benchmark: round of 50 batches (with beacon waits) | 563.5 s; commitment lead 7.0–10.0 s (20,000: 581.1 s, lead 6.9–9.9 s) |
| Container memory peak during the import and the draw (from the log) | 132 MB at rest; 210 MB peak after replaying the 20,000-entry event; 214 MB with the BLS library loaded (of 512 MB) |
| Neon CU-hours, a quiet week / the benchmark's week | No quiet week yet / 3.15 CU-hours for 15–21 Dec (setup, two dry runs, the first event, both benchmarks, five deploys): about 15 a month at that pace |
| Neon compute suspends when idle (yes / no, after how long) | Yes: idle overnight 20–21 Dec with the keep-alive pinging every 10 minutes |
| Neon storage for the benchmark event | 1.3 MB (3,000 entries, 50 batches) |
| Neon peak connections | Pooler clients: 2 steady during the draw and polling, 5 at a deploy's overlap (limit 10,000); Postgres connections near zero |
| Large event day (20,000 entries, full draw, 500 phones for an hour): Neon CU-hours, share of 100 | About 0.3 CU-hours, 0.3% |
| Neon storage for the 20,000-entry event; large events that fit under the cap | 8.0 MB; about 120 more under the free plan's 1 GB per project (45 MB used) |
| Sign-in link from production reaches an inbox and signs in | Yes (confirmed 21 Dec; the key is restricted to `mail.glassbowl.app`) |

Results for #106, the server on the Rust core (measured 22 December 2026, after deploying a3a055b):

| Measurement | Result |
|---|---|
| Replay check (`just measure-replay`) | 7 frozen events, 28,589 entries, 262 draw events, 131 batches: chain, engines and logged commitment hashes all identical |
| Render build and deploy | About 2.0 min (1.0 min on the pure-Python engine): the image now compiles the core's wheel |
| CI per run on `main` | 6.7 job-minutes, 11 billed (4.8 and 9 before); Python 110 → 147 s, image 31 → 52 s, Rust 89 → 136 s |
| Benchmark, 20,000 entries: import (Excel) / freeze | 19.99 s / 1.82 s (15.74 s / 2.21 s on 21 Dec) |
| Benchmark, 20,000 entries: draw, first / median of the rest / slowest of the rest | 2.68 / 0.97 / 1.12 s (4.10 / 1.06 / 1.70 s) |
| Benchmark, 20,000 entries: round read, first / median / slowest | 0.31 / 0.33 / 0.74 s (0.28 / 0.30 / 0.47 s) |
| Benchmark, 20,000 entries: round of 50 batches (with beacon waits) | 567.1 s (581.1 s) |
| Container memory peak during the import and the draw (from the log) | 281 MB of 512 MB; API peak 221 MB, worker peak 85 MB. 196 MB after creating the event, 261 MB after the import, rising by about 0.4 MB a batch to 281 MB by the last |

## Deploying the web app

The web app deploys from GitHub Actions, after CI. CI's web job builds and checks `web/` (`just check-web`: lint, types, tests, build) and keeps `web/dist` as the run's `web-dist` artifact for 30 days. When CI finishes, `.github/workflows/web-deploy.yml` uploads that artifact to the Pages project with wrangler (`pages deploy`):

- **Only after CI passes:** a run that failed anything deploys nothing, so a commit with failing web tests never goes live.
- **Production** is a push to `main`; a **preview** is a pull request from a branch of this repository (never a fork), on `<branch>.glassbowl-7at.pages.dev`. Previews can't sign in (`*.pages.dev` is cross-site to the API) but can read the public pages.
- **What deploys:** every push to `main` (CI runs every job there), and a pull request only when it changes the web app (otherwise CI skips the web job and there's no build). A re-run of CI on an older `main` commit deploys nothing: production only ever takes `main`'s latest commit.
- **Secrets:** `CLOUDFLARE_API_TOKEN` (an API token with Account → Cloudflare Pages: Edit) and `CLOUDFLARE_ACCOUNT_ID`, as GitHub Actions secrets.
- **Its result** is in the Actions tab (Web deploy), with the URL in the job summary; a failed upload fails the run. GitHub files a `workflow_run` run's check against `main`'s latest commit, so whether Render's `checksPass` waits for it is to be confirmed on the first deploy.

**Cutover from Pages' Git builds** (once): add the two secrets, merge the change that adds `web-deploy.yml`, and check in Pages → Deployments that the Actions upload of that commit is production and serves as before ([Checks after deploying](#checks-after-deploying)). Only then turn off the Git integration's automatic deployments (Settings → Builds → Branch control: production off, previews none). Until then both deploy the same build, which does no harm.

**Rollback:** Pages → Deployments → … → Rollback is instant. A revert on `main` deploys after CI as usual. Re-running an older run doesn't roll back: it deploys only `main`'s latest commit.

## Upgrade path

The paid Render web service and paid Postgres on Render or Neon. The API is a plain container, and Pages and the Worker are small, so moving means changing URLs, not code.
