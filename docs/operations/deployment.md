# Deployment

Glassbowl runs on free tiers, so the only fixed cost is the domain `glassbowl.app`. It has been live since 19 December 2026 (`glassbowl.app` and `api.glassbowl.app`); [#28](https://github.com/glassbowl-ph/glassbowl/issues/28) tracks the measurements on the free tiers. This page describes the setup, what it asks of the code, and the steps to bring it up.

Related: [Architecture](../code/architecture.md) · [Configuration](configuration.md) · [Measuring](measuring.md) · [Live updates](../product/live-updates.md)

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
| Web app | Cloudflare Pages, `glassbowl.app` | Built from `web/` by CI and uploaded by GitHub Actions once CI passes; CI builds the audit page's verifier (the Rust core as WebAssembly, `just wasm`) first, then installs only the web app's packages. The build pre-renders the public pages as HTML files and writes `sitemap.xml` and `llms.txt`; `_redirects` serves the home page at `/` (see [Web app](../code/web.md#search-engines-link-previews-and-agents)). `www` redirects to the apex with a Cloudflare rule. |
| DNS, proxy, cache | Cloudflare | TLS mode Full. Caches the immutable public results and bundles. |
| Email | Resend, from `mail.glassbowl.app` | SPF and DKIM records unproxied in Cloudflare DNS, plus a DMARC record. Free plan: 100 emails a day. |
| Inbound mail | Cloudflare Email Routing | `hello@glassbowl.app` for help, such as a payment that's slow to arrive. |

## What the free tiers ask of the code

- **Nothing on a timer may query Postgres while idle**, or Neon never sleeps and the compute budget runs out. The resolver polls only while batches are pending, the retention sweep runs only on requests that already use the database, the SSE `LISTEN` connection is open only while a console is connected, and rate limits count in memory. `/health` (GET and HEAD) answers without touching Postgres and is never cached; `/health/database` checks Postgres on demand, and nothing pings it on a schedule.
- **The API may restart at any time**, mid-draw included: the resolver is idempotent and resumes pending batches on boot, and SSE clients reconnect.
- **Cold starts** of about a minute: the web app shows a holding screen ("Waking up Glassbowl. The first visit after a quiet spell can take up to a minute.", and after 10 seconds that it is still waking) until `/health` answers, and payment webhooks are retried by Polar and handled idempotently.

## Deploying

- **API:** Render deploys each commit to `main` once its GitHub checks (CI) pass (`autoDeployTrigger: checksPass` in `render.yaml`), so a commit that fails them never ships. Its `buildFilter` deploys only commits that change what the image is built from (`server/`, `packages/glassbowl-draw`, the Rust core and `crates/glassbowl-py`, `Cargo.toml`, `Cargo.lock`, `.cargo/`, `pyproject.toml`, `uv.lock`, `.dockerignore`; tests and markdown aside), so a docs or web-only merge doesn't restart the API. A change to `render.yaml`, a manual deploy or a settings change always deploys. The image migrates, then serves.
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
7. **Resend and Polar:** create the `mail.glassbowl.app` sending domain in Resend's **EU region (Ireland)** and verify it, with open and click tracking off (the privacy notice at `/privacy` lists Resend in the EU and promises no tracking). Polar's production product and webhook at `https://api.glassbowl.app/polar/webhook` ([Plans and payments](../product/plans-and-payments.md)).
   - In Cloudflare, keep **Bot Fight Mode** off, so `glassbowl_session` stays the only cookie. If bot protection is ever turned on, Cloudflare sets `__cf_bm`, which the privacy notice also covers.

## Checks after deploying

The web app: `curl -s https://glassbowl.app/` and `/pricing` return the page's content and its own `<title>` (the home page through the `_redirects` rewrite), `curl -s https://glassbowl.app/events` returns the shell with `noindex`, `/robots.txt`, `/sitemap.xml` and `/llms.txt` are served, and a link preview (e.g. opengraph.xyz) shows the image and title for the home and pricing pages. Submit the sitemap in Google Search Console once the domain is verified there.

From #28: a sign-in link from production reaches an inbox and signs in; Neon shows compute suspended while the app is idle (record a week's CU-hours); memory stays within 512 MB during a draw; a load test of 500 simulated phones polling the version endpoint every 2 s; whether Cloudflare honours a 1 s `s-maxage`; a 3,000-entry import and a 50-batch round on the free instance; the database cost and peak connections of a large event day. [Measuring](measuring.md) has the scripts for these and the results.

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
