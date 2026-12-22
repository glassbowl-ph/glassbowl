# Glassbowl

Run multi-round raffle draws at your event with results anyone can check.

Glassbowl is a hosted tool for event organisers. You load your entry list, set up rounds of prizes, and draw winners in batches on a projector. Every draw can be verified by anyone in the room, on their own phone, without trusting the organiser or Glassbowl.

## How a draw stays honest

1. **Commit.** Before each batch, Glassbowl publishes a commitment: a hash of the frozen entry pool, the batch settings and a *future* round of the [drand](https://drand.love) public randomness beacon.
2. **Reveal.** A few seconds later drand publishes that round's randomness, signed by its network. Nobody, including Glassbowl, knows it in advance.
3. **Derive.** The winners follow deterministically from the commitment and the beacon (algorithm `glassbowl-draw/v1`). Anyone can re-run the draw in the browser or with the command-line verifier and get the same winners, in the same order.

Redraws for no-shows take the next position in the committed sequence. Voiding a batch needs a new commitment, and nothing is ever overwritten: the full history is in a public, hash-chained audit log.

The full algorithm, precise enough to write your own verifier, is in [`spec/glassbowl-draw-v1.md`](spec/glassbowl-draw-v1.md).

## Status

Live at [glassbowl.app](https://glassbowl.app) since 19 December 2026.

## Documentation

Everything else is in [`docs/`](docs/README.md), in three folders:

| Folder | Holds | Start with |
|---|---|---|
| [`docs/product/`](docs/product/) | What Glassbowl does and why a draw can be trusted | [Overview](docs/product/overview.md), [how a draw works](docs/product/draws.md), [verification](docs/product/verification.md) |
| [`docs/code/`](docs/code/) | How it's built and how to change it | [Architecture](docs/code/architecture.md), [development](docs/code/development.md), [testing](docs/code/testing.md) |
| [`docs/operations/`](docs/operations/) | Running it in production | [Configuration](docs/operations/configuration.md), [deployment](docs/operations/deployment.md), [measuring](docs/operations/measuring.md) |

## Quick start

Needs [uv](https://docs.astral.sh/uv/), [just](https://just.systems), Node 24 with [pnpm](https://pnpm.io), and Docker.

```sh
cp .env.example .env
just sync      # Python packages, dev tools and Node packages
just db-up     # Postgres in Docker
just check     # everything CI runs
just migrate && just serve   # the API on :8000
just web                     # the web app on :5173
```

| Path | Holds |
|---|---|
| `packages/` | `glassbowl-draw`, the Python layer over the Rust core, and the scripts that generate `vectors/` |
| `crates/` | The Rust core of the draw engine, and the native `glassbowl-verify` |
| `spec/`, `vectors/` | The algorithm's specification and its shared test vectors |
| `server/` | The API: FastAPI, Postgres, Alembic |
| `web/` | The React web app |
| `docs/` | The documentation |

## License

Two licences, by directory. The parts anyone needs to check a draw or build their own verifier are open source; the service itself is public to read but not licensed for reuse. Each directory has its own `LICENSE` file:

| Directory | Holds | Licence |
|---|---|---|
| [`spec/`](spec/) | The algorithm's specification | [Apache 2.0](spec/LICENSE) |
| [`vectors/`](vectors/) | The shared test vectors and their schemas | [Apache 2.0](vectors/LICENSE) |
| [`crates/glassbowl-core`](crates/glassbowl-core/) | The draw engine and bundle verifier in Rust | [Apache 2.0](crates/glassbowl-core/LICENSE) |
| [`crates/glassbowl-py`](crates/glassbowl-py/) | The core as a Python extension | [Apache 2.0](crates/glassbowl-py/LICENSE) |
| [`crates/glassbowl-wasm`](crates/glassbowl-wasm/) | The audit page's verifier, as WebAssembly | [Apache 2.0](crates/glassbowl-wasm/LICENSE) |
| [`crates/glassbowl-verify`](crates/glassbowl-verify/) | The command-line verifier | [Apache 2.0](crates/glassbowl-verify/LICENSE) |
| [`packages/glassbowl-draw`](packages/glassbowl-draw/) | The algorithm for Python, over the core | [Apache 2.0](packages/glassbowl-draw/LICENSE) |
| [`server/`](server/), [`web/`](web/), [`deploy/`](deploy/) and the root files | The Glassbowl service | [All rights reserved](LICENSE) |

Neither licence covers the Glassbowl name or logo. Details in [`LICENSE`](LICENSE).
