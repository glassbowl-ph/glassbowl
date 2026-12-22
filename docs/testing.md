# Testing

Every module has its own tests; `just check` runs them all, as CI does.

Related: [Development](development.md) · [Conventions](conventions.md) · [Packages](packages.md)

## What runs where

| Area | Tests | Run |
|---|---|---|
| Python draw engine | `packages/glassbowl-draw/tests`: the shared vectors, the parser's errors and slow statistical tests, on the public API (the Rust core) | `just test packages/glassbowl-draw` |
| Rust core | `crates/glassbowl-core`: unit tests, every file in `vectors/` and `vectors/bundles/` and drand fixtures | `just check-rust` |
| Native command-line verifier | `crates/glassbowl-verify`: unit tests, and every run recorded from the retired Python CLI matched byte for byte (`tests/python-cli.json`) | `just check-rust` |
| Server | `server/tests` (pytest); most need Postgres | `just test-server` |
| Web app | vitest with jsdom, next to the code they test; the Verify tests run the real WebAssembly verifier, so run `just wasm` once (and after a change to the core) before `pnpm test` | `just check-web` |

## Shared vectors

`vectors/` holds JSON test vectors that the Rust core, and any third-party verifier, must reproduce byte for byte, each with a JSON Schema in `vectors/schema/` that the tests check it against. `just vectors` generates them on the core, through `glassbowl_draw`. Once published, a changed vector means changed behaviour, which needs a new algorithm version: after `just vectors`, `git status vectors/` must show no changes unless you're making one. CI checks this with `just check-vectors`.

`vectors/bundles/` holds a real audit bundle and tampered copies, each with the verdict it must get. The Rust core runs every case, and the web app's Verify button, which runs the core as WebAssembly, runs them too.

## Server tests

- **Database tests** are marked `db` and need `TEST_DATABASE_URL`. Without it they're skipped; `just test-server` and CI set `TEST_REQUIRE_DB`, which turns a missing database into an error. Start Postgres with `just db-up` first.
- Tests connect as a restricted login (`TEST_APP_LOGIN`) in the same role as the app, so a test fails where the app would lack a grant.
- **Settings:** build them with `local_settings(...)` from `server/tests/app_settings.py`, passing whole groups to change (`local_settings(database_url, email=EmailSettings(log_only=True))`). It pins every group, so neither `.env` nor the environment (`just` loads `.env` into it) leaks into a test.
- **Fakes** (`server/tests/fakes.py`): a clock you set, an outbox that collects email (and can be "down"), beacons you publish, and a payment gateway. Tests never reach the network.
- `@pytest.mark.slow` tests are skipped by `just test-fast`; `@pytest.mark.benchmark` runs only with `just benchmark`.

## Web tests

- Tests sit next to the code they test, and talk to a fake API (`fakeApi`), never a server.
- The design tokens have their own tests: one scans stylesheets and components for raw colours (they live only in `tokens.css`), another checks every text and background pair the components use against WCAG AA in both themes.
- On a heavily loaded machine, vitest can time out; run it with fewer workers: `cd web && pnpm exec vitest run --maxWorkers=2`.

## Writing tests

- One behaviour per test, named for it (`test_a_refused_message_isnt_retried…`), arranged as arrange, act, assert.
- Through the public interface: HTTP for the server, what the user sees for the web app.
- Independent of each other and of the network.
- A regression test should fail without the fix: check it does before relying on it.
