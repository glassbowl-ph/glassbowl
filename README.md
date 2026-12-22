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

Early development. Nothing is deployed yet.

## Documentation

Everything else is in [`docs/`](docs/README.md): the [overview](docs/overview.md), [architecture](docs/architecture.md), [how a draw works](docs/draws.md), [verification](docs/verification.md), and how to [develop](docs/development.md), [test](docs/testing.md), [configure](docs/configuration.md) and [deploy](docs/deployment.md) it.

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
| `packages/` | The draw engine in Python and TypeScript, and `glassbowl-verify` in Python |
| `crates/` | The Rust core of the draw engine, and the native `glassbowl-verify` |
| `spec/`, `vectors/` | The algorithm's specification and its shared test vectors |
| `server/` | The API: FastAPI, Postgres, Alembic |
| `web/` | The React web app |
| `docs/` | The documentation |

## License

Two licences, by directory. The parts anyone needs to check a draw or build their own verifier are open source under the Apache License 2.0: `spec/`, `vectors/`, `packages/glassbowl-draw`, `packages/glassbowl-draw-ts`, `packages/glassbowl-verify`, `crates/glassbowl-core`, `crates/glassbowl-wasm` and `crates/glassbowl-verify`. The service itself (`server/`, `web/`, `deploy/`) is public to read but not licensed for reuse. Neither covers the Glassbowl name or logo. Details in [`LICENSE`](LICENSE).
