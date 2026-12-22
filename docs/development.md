# Development

Everything runs through [`just`](https://just.systems), whose recipes wrap uv and pnpm. `just check` is what CI runs and what "done" means.

Related: [Testing](testing.md) · [Configuration](configuration.md) · [Architecture](architecture.md) · [Conventions](conventions.md)

## Prerequisites

- [uv](https://docs.astral.sh/uv/) (it installs Python 3.12 if you don't have it)
- [just](https://just.systems)
- Node 24 with [pnpm](https://pnpm.io): `corepack enable` gives you the version `web/package.json` asks for
- Rust, for the draw engine: `just sync` compiles it into the Python package (`glassbowl_draw._engine`), so the server needs it too, and the web app's verifier is the same core as WebAssembly. [rustup](https://rustup.rs) installs the version `rust-toolchain.toml` pins, with the `wasm32-unknown-unknown` target it lists; a Rust that isn't rustup's can't add that target. Another install (Homebrew, say) works when it's the same version; if it's newer, clippy may warn about things CI doesn't, and CI decides
- [wasm-pack](https://rustwasm.github.io/wasm-pack/) 0.15 (`brew install wasm-pack` or `cargo install wasm-pack`), for `just wasm`, which `just web` and `just check-web` run first
- Docker, for Postgres

## First run

```sh
cp .env.example .env   # local settings; pick your own role names if you like
just sync              # .venv with the packages and dev tools, and the Node packages
just db-up             # Postgres 18 on 127.0.0.1:5432, with glassbowl and glassbowl_test databases
just migrate           # apply migrations to the development database
just serve             # the API on http://localhost:8000, with reload
just web               # the web app on http://localhost:5173, calling the local API
```

The local database trusts connections and listens on 127.0.0.1 only, so there are no passwords anywhere in the repository. Locally, sign-in emails are written to the API's log (`GB_EMAIL_LOG_ONLY=true` in `.env.example`): copy the code or the link from there.

`just serve-fixture` runs the API drawing against made-up beacons instead of drand, for working offline. Never deploy with it (the app refuses where it looks deployed).

`docker compose up` builds the API image (`server/Dockerfile`) and runs it with the database; the container migrates, then serves.

## Recipes

| Recipe | Does |
|---|---|
| `just` | List every recipe |
| `just sync` | Install the Python packages and dev tools into `.venv`, and the Node packages |
| `just check` | Everything CI runs: `check-python`, `check-draw-ts`, `check-rust`, `check-web` |
| `just check-python` | Ruff lint, format check, mypy (strict), pytest |
| `just check-draw-ts` | Lint, type check and vector tests of the TypeScript draw engine |
| `just check-rust` | rustfmt, clippy (warnings are errors), the Rust core's tests and `just differential` |
| `just differential` | The Rust core, alone and through the Python package, against the Python reference on 1,000 random raffles; `just differential 5000 --seed N` to reproduce or go further |
| `just check-web` | oxlint, tsc, vitest and the production build of the web app |
| `just fix` | Apply ruff fixes and formatting |
| `just test -k x` | pytest with arguments |
| `just test-fast` | pytest without the slow statistical tests |
| `just test-server` | The server tests, failing if the test database is missing |
| `just benchmark` | The large-list benchmark (5,000 and 20,000 entries) |
| `just vectors` | Regenerate `vectors/` from the Python implementation |
| `just check-vectors` | Regenerate `vectors/` and fail if anything changed (CI runs it) |
| `just db-up` / `just db-down` | Start or stop Postgres in Docker (the data volume is kept) |
| `just migrate` | Apply migrations to the development database |
| `just serve` / `just serve-fixture` | Run the API (against drand, or made-up beacons) |
| `just wasm` | Build the audit page's verifier (the Rust core as WebAssembly) into `web/src/audit/wasm/` |
| `just web` | Build the verifier, then run the web app's dev server |

## Workspaces

- **Python:** a [uv](https://docs.astral.sh/uv/) workspace. The root `pyproject.toml` holds the shared dev tools and their settings (ruff, mypy strict, pytest markers); each package under `packages/` and `server/` has its own `pyproject.toml`.
- **Rust:** a Cargo workspace (root `Cargo.toml`) with `crates/glassbowl-core`, `crates/glassbowl-py` (the core as a Python extension), `crates/glassbowl-wasm` (the core's verifier as WebAssembly, for the audit page) and `crates/glassbowl-verify`. `packages/glassbowl-draw` builds with maturin, so `uv sync` compiles `glassbowl-py` (about 2 minutes the first time, incremental after). Python edits are live; a Rust edit rebuilds on the next `uv sync` or `uv run`.
- **Node:** a pnpm workspace (`pnpm-workspace.yaml`) with `packages/glassbowl-draw-ts` and `web`, each with its own lockfile. The web app no longer uses the TypeScript draw engine (#107); it verifies with the WebAssembly build of the core.

## Database migrations

Migrations are in `server/migrations/` (Alembic), run as the schema owner (`GB_DATABASE_MIGRATION_URL`).

```sh
cd server && uv run alembic revision -m "add something"   # then write upgrade() and downgrade()
just migrate
```

- Models must match the migrations: a test compares them.
- Never edit a migration that has been merged; add a new one.
- Tables created by later migrations are `SELECT` and `INSERT` only for the app's role by default; a migration that needs `UPDATE` or `DELETE` on a table grants it explicitly.
- Default privileges apply to tables created by the login that ran migration 0003, so migrations must always run as that same owner.

## Working on an issue

Work items are GitHub issues in this repository, grouped into epics on the "glassbowl" GitHub Project. Each issue's body is its spec, and its "Done when" list is the acceptance criteria. Reference the issue in commits (`Closes #N`, or `Refs #N` when it's not fully done). CI runs `just check` as separate jobs (Python with a Postgres service for the database tests, the TypeScript draw engine, the web app, and the API image Render builds). A pull request runs only the jobs its changed files touch: a docs-only change runs none, a change to `vectors/` runs the Python, engine, Rust and web jobs, and a change to the core or `crates/glassbowl-wasm` runs the web job too. A change to the workflow, the `justfile` or a root manifest or lockfile runs every job, and so does every push to `main`, so Render never deploys a commit whose checks were skipped. The `ci` job passes when every needed job passed, so it's the one check to require in a branch rule.
