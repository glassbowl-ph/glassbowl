# Measuring

How to measure the deployed service on its free tiers: the scripts in `deploy/measure/`, what to read on the providers' dashboards while they run, and the results so far.

Related: [Deployment](deployment.md) · [Configuration](configuration.md) · [Testing](../code/testing.md)

## Scripts

The checks in [Deployment](deployment.md#checks-after-deploying) that need numbers have scripts in `deploy/measure/` (`glassbowl_measure`). Each takes `--base-url` (default `https://api.glassbowl.app`), so it can be tried first against a local `just serve-fixture` (`--base-url http://localhost:8000`). Each prints a markdown table to paste into #28. Wake the API first (`curl https://api.glassbowl.app/health`): a sleeping instance takes about a minute to answer.

- **Poll load test:** `just measure-poll --event <id>`. It simulates 500 phones (`--phones`) polling the event's version endpoint every 2 s (`--interval`) for 5 minutes (`--minutes`), each starting at a random point within the first interval. Like the live view, each phone sends `If-None-Match` with its last ETag, so most answers are 304. At most 200 requests are in flight at once (`--concurrency`). It reports requests, errors by status and latency p50/p95/p99/max, per minute and overall, then the requested load against the requests actually sent. If the client sent noticeably fewer than asked, whatever the cause (a slow client, slow answers, timeouts), it warns: the load was lighter than asked, so run it from a faster machine or connection. It is harsher than real phones: it polls at a fixed rate with no backoff, and doesn't fetch the index or results when the version moves, whereas the live view (`web/src/public/usePublicState.ts`) schedules each poll after the last answer and backs off from 2 s to 15 s on errors. Use an event with a frozen list, such as the benchmark's. The live view itself polls every 1.5 s while a draw is active, so 2 s is slightly gentler.
- **Cache check:** `just measure-cache --event <id>`. It requests the version endpoint, the event summary, the immutable index and the latest immutable result twice each, 2 s apart. It reports `cf-cache-status`, `Age`, `Cache-Control` and any `s-maxage`. The immutable answers should be a `HIT` the second time. The version endpoint says `no-cache` and sends no `s-maxage`, so every poll reaches the API, and #28's 1 s `s-maxage` question applies only if the origin starts sending one.
- **Remote benchmark:** `just measure-benchmark` imports a 3,000-entry Excel list (`--entries`; the same generated people as `just benchmark`) and freezes it. It then draws a round of 50 batches of 10 (`--batches`) against real drand, waiting for each batch to be revealed and reading the round as the console does; the `round read` is the read that first shows the batch revealed. It times each step. If a run fails after the event exists, it prints `Event: <id>; rerun with --event <id>`. It signs in with your session: set `GB_MEASURE_SESSION` to the value of the `glassbowl_session` cookie from the browser's developer tools, signed in to the app. Use `read -rs GB_MEASURE_SESSION && export GB_MEASURE_SESSION` to keep it out of shell history. The scripts never take it as an argument and never print it.
  - **Comparing runs:** `--save local.json` keeps a run's timings, and `--compare local.json` prints them beside the next run's. For a like-for-like comparison, run it against a local `just serve`, then against production. `just benchmark` prints the in-process figures at 5,000 and 20,000 entries.
  - **Plan:** the run creates a real event, which counts against the account. 3,000 entries need an **Event Pass**, because Free allows 1,000 entries and one live free event at a time (an event stays live until the end of the day after its freeze). When the plan is too small, the script starts the Event Pass checkout and prints its link. It then waits up to 15 minutes (`--pass-wait`) for the payment webhook to change the plan. With `GB_POLAR_SERVER=sandbox`, a test card pays. With production Polar, it costs a real $9. No setting or API call lifts the plan without a payment, by design. `--event <id>` uses an empty event you have already paid for in the app instead, or one granted a plan (next item).
  - **Grant (owner only):** for sizes no plan sells, such as the 20,000-entry event day, `just measure-grant --event <id> --entries 20000` puts an empty, unfrozen event on a plan without a payment: the Event Pass up to 3,000 entries, a custom plan of exactly `--entries` above that (up to 20,000). It connects as the schema owner, from `GB_MEASURE_OWNER_DATABASE_URL`: Neon's direct connection string for the owner, pasted as the console gives it (`sslmode` and `channel_binding` are converted for asyncpg). Like the session, it's never an argument and never printed. It shows the event and its plan and asks before changing it (`--yes` skips the question). The change goes through the same service as the payment webhook, so a frozen event is refused and the event's public audit log records `plan.changed`. Then run `just measure-benchmark --event <id> --entries 20000`.
  - **Beacon waits:** the round's total includes about 10 s of beacon wait per batch, which is drand's time, not the server's. Read the `draw` and `round read` rows for the server's work, and `beacon wait: median` for the wait.
- **Replay check (read-only):** `just measure-replay` replays every frozen event's draws on the Rust core, before and after a change to the engine. For each event it verifies the audit chain and checks that the draw log replays, with each batch's commitment hash equal to the `commitmentHash` logged when it was drawn. (Until #109 it also compared the Rust core with the Python reference.) It prints a table with event IDs cut to 8 characters, reads entry IDs and hashes only, and exits 1 on any difference. It connects from `GB_MEASURE_READONLY_DATABASE_URL` only (never an argument, never printed), opens every transaction read-only and refuses to run unless Postgres confirms it. Use the direct endpoint, not the pooler. Give it a role that can only read what the check needs, created once in Neon's SQL editor as the owner (no private columns or labels):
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

## Reading the dashboards

While the poll test and the benchmark run, read the providers' dashboards over the same window:

- **Render:** the free instance (0.15 CPU, 512 MB) shows no memory or CPU graphs; those are for paid plans. Memory comes from the log instead (the service → Logs): after every request that changes something (an import, the freeze, a draw) and after each reveal, the API logs a line such as `INFO glassbowl_server.memory: memory after POST /events/{event_id}/entries/import: container 230 MB (peak 310 MB); API peak 150 MB; worker peak 95 MB`. The container's figures are what the 512 MB limit counts (both processes and the page cache), from cgroup v2; the API and worker peaks are each process's own. Record the highest container peak during the import and the draw, and after a restart, when the first draw replays the event's log from scratch. The service's Events list shows any restart, an out-of-memory one included. CPU can't be measured on the free plan; the poll test's latency stands in for it.
- **Neon** (the project → Monitoring, and Billing for usage):
  - **CU-hours a week:** record a quiet week and the week with the benchmark; the free plan allows 100 compute-hours a month.
  - **Compute suspended while idle:** the compute shows Idle, and the graphs drop to zero, within minutes of the last request. If it never suspends, something is querying on a timer.
  - **Storage per event:** run `SELECT pg_size_pretty(pg_database_size(current_database()))` in the SQL editor before and after the benchmark; the difference is one 3,000-entry, 50-batch event. Repeat it for the 20,000-entry event.
  - **Peak connections:** the Connections graph during the poll test and the draw, pooled and direct.

## Results

Each run is kept, dated, so the next one has something to compare with.

### #28, the free tiers (measured 19–21 December 2026)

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

### #106, the server on the Rust core (measured 22 December 2026, after deploying a3a055b)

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
