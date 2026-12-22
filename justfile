# Run `just` to list the recipes. Local settings come from .env (copy .env.example).

set dotenv-load

default:
    @just --list

# Install the packages and dev tools into .venv, and the Node packages' into their node_modules
sync:
    uv sync
    pnpm install --frozen-lockfile

# Everything CI runs: the Python checks, the TypeScript draw engine's, the Rust core's and the web app's
check: check-python check-draw-ts check-rust check-web

# Lint, formatting, types and tests for the Python packages and the server
check-python: lint format-check typecheck test

# Lint with ruff
lint:
    uv run ruff check

# Check formatting without changing files
format-check:
    uv run ruff format --check

# Apply lint fixes and formatting
fix:
    uv run ruff check --fix
    uv run ruff format

# Type check (mypy, strict)
typecheck:
    uv run mypy

# Run the tests; pass pytest arguments, e.g. `just test -k merkle`
test *args:
    uv run pytest {{ args }}

# Lint, type check and test the TypeScript draw engine, which must pass every file in vectors/
check-draw-ts:
    cd packages/glassbowl-draw-ts && pnpm lint && pnpm typecheck && pnpm test

# Format check, lint (warnings are errors) and test the Rust core, which must pass every file in vectors/
check-rust:
    cargo fmt --all --check
    cargo clippy --workspace --all-targets --locked -- -D warnings
    cargo test --workspace --locked
    just differential
    just check-cli-parity

# The Rust core, alone and through the Python binding, against the Python reference on random
# raffles (a fresh seed each run, printed)
differential count="1000" *args:
    #!/usr/bin/env bash
    set -euo pipefail
    cases="$(mktemp "${TMPDIR:-/tmp}/glassbowl-differential.XXXXXX")"
    trap 'rm -f "$cases"' EXIT
    uv run python packages/glassbowl-draw/scripts/generate_differential.py --out "$cases" --count {{ count }} {{ args }}
    GLASSBOWL_DIFFERENTIAL_CASES="$cases" cargo test -p glassbowl-core --locked --test differential -- --ignored
    uv run python packages/glassbowl-draw/scripts/check_differential.py "$cases"

# Record what the Python glassbowl-verify prints for each run the native one must match
cli-parity:
    uv run python packages/glassbowl-verify/scripts/generate_cli_parity.py

# Fail if the Python CLI's output has drifted from what the native CLI is tested against
check-cli-parity: cli-parity
    git diff --exit-code -- crates/glassbowl-verify/tests/python-cli.json

# Regenerate vectors/, computed by the Rust core through glassbowl_draw (changing published vectors changes v1)
vectors:
    uv run python packages/glassbowl-draw/scripts/generate_vectors.py
    uv run python packages/glassbowl-draw/scripts/generate_bundle_cases.py

# Fail if regenerating vectors/ changes anything (they are part of v1; CI runs this)
check-vectors: vectors
    git diff --exit-code -- vectors/
    test -z "$(git ls-files --others --exclude-standard vectors/)"

# Run the tests without the slow statistical ones
test-fast *args:
    uv run pytest -m "not slow" {{ args }}

# Run the large-list benchmark (5,000 and 20,000 entries; needs `just db-up`) and print timings
benchmark:
    TEST_REQUIRE_DB=1 uv run pytest server/tests -m benchmark -s -q

# Start Postgres in Docker (development and test databases)
db-up:
    docker compose up -d --wait db
    docker compose exec -T db sh /docker-entrypoint-initdb.d/app-login.sh

# Stop Postgres; the data volume is kept
db-down:
    docker compose down

# Apply migrations to the development database
migrate:
    cd server && uv run alembic upgrade head

# Run the API with reload on http://localhost:8000 (needs `just db-up`)
serve:
    uv run uvicorn --factory glassbowl_server.app:create_app --reload --app-dir server/src

# The API as `just serve` does, drawing against made-up beacons instead of drand (local only)
serve-fixture:
    GB_DRAWS_FIXTURE_BEACONS=true uv run uvicorn --factory glassbowl_server.app:create_app --reload --app-dir server/src

# Poll load test: simulated phones polling an event's version endpoint (docs/deployment.md)
measure-poll *args:
    PYTHONPATH=deploy/measure uv run python -m glassbowl_measure.poll {{ args }}

# Cache check: what Cloudflare does with the public version endpoint and immutable answers
measure-cache *args:
    PYTHONPATH=deploy/measure uv run python -m glassbowl_measure.cache {{ args }}

# Grant: put an unfrozen event on a plan without a payment, as the schema owner (needs GB_MEASURE_OWNER_DATABASE_URL)
measure-grant *args:
    PYTHONPATH=deploy/measure uv run python -m glassbowl_measure.grant {{ args }}

# Replay check: every frozen event's draws on the Rust and Python engines, read-only (needs GB_MEASURE_READONLY_DATABASE_URL)
measure-replay *args:
    PYTHONPATH=deploy/measure uv run python -m glassbowl_measure.replay {{ args }}

# Remote benchmark: import, freeze and a round of batches against real drand (needs GB_MEASURE_SESSION)
measure-benchmark *args:
    PYTHONPATH=deploy/measure uv run python -m glassbowl_measure.benchmark {{ args }}

# Run the server tests against the Docker database
test-server *args:
    TEST_REQUIRE_DB=1 uv run pytest server/tests {{ args }}

# Build the audit page's verifier as WebAssembly into web/src/audit/wasm/ (needs rustup's wasm32 target and wasm-pack)
wasm:
    wasm-pack build crates/glassbowl-wasm --target web --no-pack --profile wasm --out-dir ../../web/src/audit/wasm

# Lint, type check, test and build the web app
check-web: wasm
    cd web && pnpm lint && pnpm typecheck && pnpm test && pnpm build

# Run the web app on http://localhost:5173 against the local API (`just serve`)
web: wasm
    cd web && pnpm dev
