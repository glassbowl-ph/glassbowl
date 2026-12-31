# Live updates

The operator console, the projector and audience phones all follow an event as it's drawn, without costing the database anything while nobody is watching.

Related: [How a draw works](draws.md) · [Verification](verification.md) · [Architecture](../code/architecture.md)

## Operator console: Server-Sent Events

`GET /events/{id}/stream` (owner or operator) is a Server-Sent Events stream. Each message is one audit record, as it's committed, in order: `event` is the record's type, `id` its seq, `data` the record.

- The console opens it with `?after=<seq>`, the audit head it loaded its state at, so nothing in between is missed. A reconnecting browser sends `Last-Event-ID`, which wins.
- Access is checked when the stream opens, and the stream holds no pooled connection while it waits.
- Every audit append sends `NOTIFY glassbowl_audit` in its own transaction, so records from any process (the resolver included) or instance arrive.
- The server holds a `LISTEN` connection only while a console is connected, so an idle event costs no database time. `LISTEN` needs a session-level connection: with Neon, point `GB_DATABASE_LISTEN_URL` at the direct endpoint, not the pooler (it defaults to `GB_DATABASE_URL`).

## Projector and phones: polling immutable results

The projector and phones need no account.

1. They poll `GET /public/events/{id}/version` every 1–2 s: `{"version", "index"}` with an ETag, answering `304` while the version hasn't moved. The server holds each event's version in memory for `GB_LIVE_VERSION_CACHE_TTL` (1 s), so polling costs at most one query a second per event, and none once clients stop. Once a change to the event's log commits, the server forgets the held version (and the newest bundle's), so the next poll reads the new one: a change shows on the next poll, not up to a second later. Changes that never show publicly, such as an upload or a rename, clear it too, which costs one extra query on the next poll. The forgetting is in memory, so it reaches only the process that made the change; the API runs as one process. The projector, after a change (nudged by its console, or drawing from its own bar), asks at once, then every 250 ms for 1.5 s while the version hasn't moved, which now mostly covers the request and render time; phones keep the usual pace.
2. When the version moves, they fetch its index, `GET /public/events/{id}/versions/{v}`: round settings, and each batch's status and latest result URL.
3. Then any result they haven't seen, `GET /public/events/{id}/results/{seq}`: the batch as it stood once audit record `seq` was logged (commitment and hash, beacon with its signature, winners and redraws, void reason).

Indexes and results are a pure function of the append-only log, so they never change and are served with `Cache-Control: public, max-age=31536000, immutable` for Cloudflare to keep. A redraw or void doesn't change an existing URL; it adds a new one. Errors are `no-store`, so a URL that isn't public yet is never cached. Public views hold entry IDs only, never labels.

## The publishing rule

- Round settings and commitments are public as soon as they're logged.
- Reveals, redraws and voids are public at once in a round with live view on.
- With live view off, they're logged as usual but published only when the round has all its winners, all together, or once the event closes (`event.closed`, logged when its owner deletes their account); after that, at once. Events closed before `event.closed` existed keep theirs held.
- Publication never goes back, even if a void later reopens the round.

Live view off keeps results off the projector and phones; it doesn't make them secret. The draw stays verifiable, so once a batch's beacon is out, anyone with the entry list can compute its winners from its public commitment.

## Keeping the API awake

The API runs on a free instance that sleeps after 15 minutes without traffic and takes about a minute to wake. A Cloudflare Worker pings `GET /health` every 10 minutes, and the web app pings it on load (showing "Waking up Glassbowl…" with a still bowl until it answers) and every 10 minutes while a tab is visible.

The keep-alive must not keep the database awake, so `/health` answers without querying Postgres; `/health/database` checks Postgres on demand only.
