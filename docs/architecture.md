# Architecture

A monorepo with one API, one web app, and a draw algorithm in a Rust core that the API, the audit page and the command-line verifier run, with the Python reference and the TypeScript port kept identical to it by shared test vectors until #109 retires them (#66).

Related: [Overview](overview.md) · [Server](server.md) · [Web app](web.md) · [Packages](packages.md) · [Deployment](deployment.md)

## Components

```mermaid
flowchart LR
    subgraph Browser
        App[Organiser app and operator console]
        Pres[Presenter window]
        Audit[Audit page and Verify]
    end
    subgraph API["API (FastAPI)"]
        Routes[Routes] --> Services[Services]
        Services --> Repos[Repositories]
        Resolver[Batch resolver]
        Engine[glassbowl-draw]
        Services --> Engine
        Resolver --> Engine
    end
    App -- "cookie + X-Glassbowl-Client" --> Routes
    App -. "SSE stream" .- Routes
    App -- "BroadcastChannel" --> Pres
    Pres -- "poll public views" --> Routes
    Audit -- "poll public views, bundle" --> Routes
    Audit -- "beacons" --> drand[(drand relays)]
    Audit --> Wasm[glassbowl-wasm]
    Repos --> PG[(Postgres)]
    Resolver -- "beacons" --> drand
    Services --> Resend[Resend]
    Services --> Pay[Polar: payments]
    CLI[glassbowl-verify] -- "bundle" --> Routes
    CLI -- "beacons" --> drand
```

- **The API** owns all state. Postgres holds events, entry lists, rounds and the audit log; the in-process **resolver** reveals batches when their beacon is due.
- **The draw engine** is a library, not a service: the API imports `glassbowl_draw`, the Rust core as a Python extension; the audit page the Rust core as WebAssembly, the native `glassbowl-verify` the Rust core (its Python version the pure-Python engine it pins). All of them replay the same draw log to the same result.
- **The web app** is a static build. The console follows the API's event stream; the presenter and audit page read only the public, cacheable views, so they show exactly what's public.

## Repository layout

| Path | Holds |
|---|---|
| `packages/glassbowl-draw/` | The draw engine in Python (`glassbowl_draw`) |
| `packages/glassbowl-draw-ts/` | Its TypeScript port, unused since #107, until #109 |
| `packages/glassbowl-verify/` | `glassbowl-verify` in Python, until #109 |
| `crates/glassbowl-wasm/` | The core's verifier as WebAssembly, for the audit page |
| `crates/glassbowl-verify/` | `glassbowl-verify`, the command-line verifier, built from the Rust core |
| `spec/` | The `glassbowl-draw/v1` specification, a contract for third-party verifiers |
| `vectors/` | Shared JSON test vectors and their schemas; real and tampered audit bundles |
| `server/` | The API (`glassbowl_server`), its Alembic migrations, Dockerfile and tests |
| `web/` | The React app |
| `docs/` | This documentation |
| `justfile`, `pyproject.toml`, `pnpm-workspace.yaml` | Recipes; the uv workspace and shared Python tool settings; the pnpm workspace |
| `compose.yaml`, `.env.example` | Local Postgres (and the API image); local settings |

Planning documents and design notes don't live in the repository: decisions that matter to code go in the GitHub issue or in a code comment.

## Data flow of one draw

1. The operator's console calls the API to commit a batch. The API locks the event row, replays the draw log with `glassbowl-draw`, appends a `draw.commit` record to the audit chain and records the batch as pending, in one transaction.
2. Every audit append sends `NOTIFY`; the console's SSE stream picks it up. The public version moves, and the presenter and phones fetch the new commitment.
3. When the beacon round is due, the resolver fetches and verifies it, appends `draw.reveal` and removes the pending batch, again in one transaction under the event lock.
4. The console sees the reveal on its stream and tells the presenter to show it; phones fetch the immutable result and can verify it at once.

Details: [How a draw works](draws.md), [Live updates](live-updates.md).

## Principles that cut across the code

- **The audit log is the source of truth for draws.** Batches, winners and commitments are derived by replaying it; nothing about a draw is stored only outside it, and nothing in it is ever changed.
- **Determinism.** Anything hashed or sampled is canonical JSON of strings, booleans and safe integers. No clocks, randomness, floats or ordering accidents.
- **Idle costs nothing.** Nothing on a timer queries Postgres while idle; caches and rate limits live in memory.
- **Public views are immutable.** Everything the projector, phones and verifiers read is a pure function of the append-only log, served with long cache lifetimes.
- **Tenancy in the repository.** Each event repository is built for one account, so another tenant's event is simply not found.
- **One place for each rule.** Roles in `services/permissions.py`, plan limits in `rules/plans.py`, HTTP status codes in `errors.py`.
