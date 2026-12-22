# CLAUDE.md

This file guides Claude Code (claude.ai/code) in this repository.

## What this is

Glassbowl is a hosted tool for organisers to run multi-round raffle draws at their events: genuinely random, publicly verifiable draws in batches per round, a live projector view and audited redraws. Each batch commits to a future drand beacon round, and winners follow deterministically from it, so anyone can re-run any draw. Start with `docs/README.md`; `docs/overview.md` has the vocabulary (entry, round, batch, commitment, beacon, redraw, void, freeze).

## Commands

Everything runs through `just` (recipes wrap uv and pnpm). `just check` is what CI runs and what "done" means.

```sh
just sync              # install Python packages, dev tools and Node packages
just check             # check-python + check-draw-ts + check-rust + check-web
just check-python      # ruff lint, format check, mypy (strict), pytest
just fix               # apply ruff fixes and formatting
just test -k name      # pytest with arguments (e.g. one test); just test-fast skips @pytest.mark.slow
just db-up             # Postgres in Docker; needed by the server's @pytest.mark.db tests
just test-server       # server tests, failing (not skipping) without the database
just migrate && just serve   # the API on :8000
just web               # the web app on :5173 (builds the verifier's WebAssembly first: `just wasm`)
just vectors           # regenerate vectors/ (must leave them unchanged unless v1 is changing, which it never does)
just check-rust        # rustfmt, clippy, the Rust tests, `just differential` and `just check-cli-parity` against the Python reference
just cli-parity        # re-record what the Python CLI prints, for the native CLI's parity test
```

- Local settings come from `.env` (copy `.env.example`); `just` loads it into the environment.
- On a loaded machine, web tests can time out: `cd web && pnpm exec vitest run --maxWorkers=2`. Running them without `just check-web` needs `just wasm` first (the Verify tests load the real WebAssembly).
- Don't run server code from inside `server/src/glassbowl_server/integrations/`: `email.py` there shadows the standard library.

## Layout

| Path | What |
|---|---|
| `packages/glassbowl-draw/` | The draw engine for Python (`glassbowl_draw`): Python modules over the Rust core, built with maturin; the drand client is its only I/O. The pure-Python reference is `glassbowl_draw._reference` (generates `vectors/`) |
| `packages/glassbowl-draw-ts/` | Its TypeScript port; nothing uses it since #107, and it goes in #109 |
| `crates/glassbowl-core/` | The Rust core replacing both (#66): the server (through `glassbowl-py`), the audit page (through `glassbowl-wasm`) and the native CLI use it. The Python reference stays until #109 |
| `crates/glassbowl-py/` | The core as a PyO3 extension, built into `glassbowl-draw` as `glassbowl_draw._engine`; `uv sync` needs Rust |
| `crates/glassbowl-wasm/` | The core's verifier as WebAssembly, for the audit page's Verify button; `just wasm` builds it into `web/src/audit/wasm/` (gitignored), and `just check-web` and `just web` run it first |
| `crates/glassbowl-verify/` | The native `glassbowl-verify`, released from `glassbowl-verify-v*` tags with dist; matches the Python CLI byte for byte (`tests/python-cli.json`) |
| `packages/glassbowl-verify/` | `glassbowl-verify` in Python, until #109 |
| `spec/glassbowl-draw-v1.md` | The algorithm spec for third-party verifiers. A contract: keep it in step with the code |
| `vectors/` | Shared JSON test vectors (with JSON Schemas) every engine must pass byte for byte |
| `server/` | FastAPI app `glassbowl_server`, Alembic migrations, tests |
| `web/` | React app (Vite, TypeScript, react-router, vitest) |
| `docs/` | Documentation, one topic per page, linked from `docs/README.md` |

`plans/` is gitignored: local planning and design notes. Don't add planning docs to the repo; decisions that matter to code go in the issue or a code comment.

## Server architecture

Routes (`api/`) → services (`services/`) → repositories (`repositories/`), SQLAlchemy 2 async with asyncpg. Pure business rules in `rules/` (plans, retention, logos); outside services in `integrations/` (Resend email, payments); `draws/`, `entries/`, `live/`, `audit/` for those domains. Full map and routes: `docs/server.md`.

- Domain errors map to HTTP status codes only in `errors.py`. Error body: `{"error": {code, message, details}}`.
- Services check roles via `services/permissions.py`; routes never decide. Tenancy: `EventRepository` is built per account, so other tenants' events are 404.
- Every change to an event appends to its hash-chained audit log in the same transaction. Payloads hold account IDs, never emails (the log becomes public), and their shape is checked by verifiers.
- The app's database role (`glassbowl_app`) gets SELECT and INSERT by default; a migration needing UPDATE or DELETE grants it. Never edit a merged migration; models must match migrations.
- **Nothing on a timer may query Postgres while idle** (Neon free tier: 100 compute-hours a month). Caches and rate limits live in memory.
- Settings are grouped models in `config.py`, each read from a `GB_GROUP_FIELD` variable (`GB_DATABASE_URL`, `GB_EMAIL_RESEND_API_KEY`, `GB_LIMITS_SIGN_IN_PER_IP`). `.env.example` and `docs/configuration.md` list them all. In tests build settings with `local_settings(...)` from `server/tests/app_settings.py`, which pins every group so `.env` can't leak in.
- Tests use fakes from `server/tests/fakes.py` (clock, outbox, beacons, payment gateway); nothing reaches the network.

## Rules for the draw engine

The algorithm is `glassbowl-draw/v1`. Anyone must be able to re-run a draw and get the same winners, so:

- **Never change v1 behaviour.** Any change to output bytes for the same input is a new algorithm version, not a fix.
- **Python, TypeScript and Rust move together.** A behaviour change lands with updated vectors in `vectors/`, and every implementation passes them.
- **Determinism only.** No clocks, no system randomness, no floats, no dict-order or locale dependence in anything that is hashed or sampled.
- **Canonical JSON is RFC 8785 (JCS)**, values limited to strings, booleans and integers with |x| < 2^53. The encoder rejects anything else.
- Keep seed derivation in its own function, separate from sampling.

## Key product decisions

Changing one of these is a product decision, not a code change. Details in `docs/`.

- Randomness: commit, then reveal against **drand quicknet**, one beacon per batch. If drand is unavailable, the batch is voided and recommitted.
- Redraws: a single-winner redraw takes the next position in the committed sequence. Voiding a batch or round needs a new commitment. Nothing is ever overwritten; the audit log is append-only and hash-chained.
- Roles: each event has one owner and, on paid plans, up to 3 operators. Operators run the event with the owner: add and edit rounds not started, upload, map and lock the list, draw, redraw and void. The event's details (date, time zone, retention), inviting and removing operators, buying the Event Pass, the logo and deleting private columns stay the owner's. A freeze counts and locks the owner's account, whoever locks.
- An entry is one row of the list (a person or a ticket) and can win once per round. Winners of earlier rounds are excluded by default, settable per round. IDs are auto-assigned (`GB-0001`…) when the list has none.
- The presenter reveals each batch in the mode the operator picks: **whole batch** (default; up to 10 winners per screen in a 5 × 2 grid, Next for the next 10) or **one at a time**. Winners appear in committed order. The 10 is a presenting limit only; batch size isn't capped.
- Themes: every screen has light and dark, following the device setting until the person picks with a sun/moon toggle in the top bar, which is remembered. The presenter is dark by default; the operator can switch the projector to light for a bright room (winners then sit on gold tiles, as gold text on white is unreadable). Emails are light, with a dark version in mail clients that support it.
- Pricing: Free up to 1,000 entries per event (3 rounds, owner only, two live free events at a time); a one-off **Event Pass** at $9 per event up to 3,000 entries; nothing above that in v1 (custom plans withdrawn, #74; redesign in #50), so the pricing page shows larger events as coming soon. Verification is never paywalled.
- Payments: **Polar** is the reseller and merchant of record (it handles tax, refunds and disputes); hosted one-time checkout through `polar-sdk`, and a signed, idempotent webhook (Standard Webhooks).
- Hosting: free tiers, so the only fixed cost is the domain `glassbowl.app`. API on a Render free web service in Frankfurt (`api.glassbowl.app`, sleeps after 15 min idle, kept warm by a Cloudflare Worker pinging `/health`); Postgres on Neon Free in Frankfurt; web app on Cloudflare Pages (`glassbowl.app`); Cloudflare DNS and proxy; email through Resend's HTTP API from `mail.glassbowl.app`. `/health` never queries Postgres (`/health/database` does, on demand). Deploys: Render deploys main once CI's checks pass (`render.yaml`); GitHub Actions uploads CI's web build to Pages once CI passes (`web-deploy.yml`: main to production, same-repo PRs as previews); the keep-alive Worker is in `deploy/keepalive/`.
- Online only for v1; offline mode is deferred.

## Work items

GitHub issues in this repo, grouped into epics (parent issues with sub-issues) on the "glassbowl" GitHub Project. Each issue's body is its spec and its "Done when" list the acceptance criteria. Reference the issue in commits (`Closes #N`, or `Refs #N` when not fully done).

## Keep in step

- A behaviour change updates the doc page that describes it (`docs/`), in the same change.
- A new setting goes in `config.py`, `.env.example` and `docs/configuration.md`.
- A change to the algorithm's code keeps `spec/glassbowl-draw-v1.md` accurate and `just vectors` byte-identical.
