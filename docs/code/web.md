# Web app

The React app (`web/`): Vite, React, TypeScript and react-router, built with pnpm and deployed to Cloudflare Pages at `glassbowl.app`. It holds the organiser's app, the operator console, the presenter window and the public audit page.

Related: [Architecture](architecture.md) · [Live updates](../product/live-updates.md) · [Verification](../product/verification.md) · [Conventions](conventions.md)

## Screens

| Path | Screen | Who |
|---|---|---|
| `/` | Home: what Glassbowl does, how a draw works, checking a draw | anyone |
| `/sign-in` | Sign in: the email address, then the code from the sign-in email in six boxes (paste and the browser's one-time-code autofill fill them all and sign in; typing into the last empty box does too), with "Send a new code" after a 60 s countdown, at once when the code is spent or expired. The email's link (`/sign-in?token=…`) signs in directly | anyone |
| `/events` | Your events, with each event's date, entry and round counts, and Continue setup on one not locked in yet, owned or operated; a finished event (every round drawn) shows "Finished · all checked" and links to its record and its event page. With no events, the empty state holds the one New event button | signed in |
| `/events/new` | New event: the date can't be before today in the chosen time zone (the input's `min`, and an inline error), the server's rule too; an event already saved with a past date keeps it and its other details stay editable. Time zones are offered by their current IANA names (`Asia/Kolkata`, not `Asia/Calcutta`; a saved old name still shows), with each one's UTC offset on the event's date (`setup/timeZones.ts`) | signed in |
| `/events/:id` | The event, in tabs: Overview (status, entries, rounds drawn so far, the console and the public record), Entries, Rounds and People (`?tab=entries`, `rounds`, `people`). People shows only on a plan with operators, and it's the one tab the owner or an operator can open while still setting the event up; otherwise the page sends them to the setup step to do next | member |
| `/events/:id/setup/{details,rounds,entries,columns,check,lock}` | The setup steps: details, rounds, upload, columns, check the list, lock in (with the upgrade prompt where a limit applies). An operator gets every step, but sees the event's details read-only (Continue goes on to the rounds, saving nothing, and there's no logo), and where the Event Pass is offered, is told only the owner can buy it instead of a Buy button | owner, operator |
| `/events/:id/console` | Operator console: pre-draw check, draw batches, redraw, void, open the presenter | owner, operator |
| `/events/:id/present` | Presenter window for the projector, full screen outside the app's frame: shows the public results with entry labels, steps through them, and can draw the next batch | owner, operator |
| `/v/:id` | Public audit page with the Verify button; the projector's QR code points here | anyone |
| `/pricing` | Plans | anyone |
| `/how-it-works` | How the draw picks its winners in five plain steps, with the method folded away under "The full detail" and linked to its sources on GitHub and drand | anyone |
| `/faq` | Questions about the draw and about checking one, in two groups that open in place | anyone |
| `/privacy`, `/terms`, `/dpa` | The privacy notice, the terms of use and the data processing terms (organisers as controllers of their entry lists, Glassbowl as processor), linked from the footer; who runs Glassbowl and the date they last changed are in `pages/legal/operator.ts` | anyone |
| `/design` | Every component in both themes; internal, nothing links to it | anyone |

## Code layout

One folder per feature under `web/src/`:

| Folder | Holds |
|---|---|
| `setup/` | The setup steps, round configuration (`RoundEditor`, `rounds.ts`, `reveal.ts`, also used by the console) and the plan and checkout prompts |
| `events/` | The event page and its tabs, its entry table and People: the owner invites operators (up to the plan's limit, invited ones included), sends a failed invite again, resends one not used yet, and removes them; an invite not yet used shows as Invited, and one whose email didn't send says so. Each person's avatar takes a tone by their place in the list, so addresses that start alike still look different. Once the list is locked in, its owner and operators see it read-only and can download the ID list. The Entries tab says when the private columns go, and only the owner can delete them now (`PrivateColumns.tsx`) |
| `console/` | The operator console: its state hooks (`useRoundStates`, `usePresenterLink`, `useEventStream`), the round panel, dialogs and the pre-draw check |
| `presenter/` | The presenter window: the link to the console (`channel.ts`, `useConsoleLink`), the controls (keys, clicker, full screen, the control bar and confirm card in `Controls.tsx`), the next step (`nextAction.ts`) and the screens |
| `audit/` | The public record and its check: `engine.ts` loads the verifier (`crates/glassbowl-wasm`, built into `audit/wasm/`), `verify.ts` runs it, `beacons.ts` fetches drand's beacons for it and `words.ts` words its findings |
| `public/` | The public API client and polling (`usePublicState`) that the presenter and audit page share, and drand helpers |
| `pages/`, `layouts/` | Stand-alone pages (home, your events, sign-in, pricing, how it works, FAQ, the legal pages in `pages/legal/`, not found, the design preview), the public nav and footer, and the app's frames. The account menu links to your events, signs out or deletes the account (`DeleteAccountDialog.tsx`, confirmed by typing the email; afterwards signed out on the home page) |
| `theme/` | The light and dark theme choice and its toggle |
| `auth/`, `wake/` | The signed-in account; the "Waking up the server…" gate |
| `lib/` | What several features share: dates, the ticking clock, error messages, `useLoaded` |
| `components/` | The design system (`ui/`, `presenter/`) and the whole-page load states |

`api.ts` is the signed-in API client and `paths.ts` builds the app's own event paths. `test/fakeApi.ts` is the fake API every test uses.

## How the screens talk

- **API:** `api.ts` sends the session cookie and the `X-Glassbowl-Client` header on every request; errors arrive as `{"error": {code, message, details}}`.
- **Console:** loads the event's state, then follows the SSE stream from that audit head (`useEventStream`). A batch locked in elsewhere (the presenter's bar, another console) brings its round up. "Lock in and draw" asks first, with the presenter's confirm lines (how many winners and how they're shown, who can win, the countdown). The pre-draw check's presenter row follows the window as it opens, loses its connection or closes, and the random number check gives the time it answered. Under the newest batch's winners the console says how many alternates it has left for redraws; with none, Redraw a no-show is off and says to void the batch instead. The batches table labels a batch locked in again after a void "locked in again", as the audit page does, shows a void's random number as "not used", and a redraw of a redraw as the whole chain ("T025 (for T006 → T049)"). The result card says whether the batch is on the projector, waiting there, already shown (the presenter's status lists the batches it has gone past), or held, in a round with live view off, until the round is complete.
- **Presenter:** needs an account on the event (an event it can't open shows "Event unavailable"). Results come from the public views, so the projector shows only what's public; labels, reveal modes and the rounds come from the operator's session. The console can drive it over a `BroadcastChannel` (`presenter/channel.ts`): next, reveal mode, projector theme, status. Before the entry list is locked in, it says so ("The entry list isn't locked in yet.") with a link to setup's Lock in step, no Live badge and nothing to draw. It also runs on its own, on the same screen:
  - Space, →, Page Down or a click is Next; ←, Page Up is Back; F is full screen. A hint with these keys shows for the first 8 seconds.
  - Moving the mouse shows a control bar for 3 seconds (never during a countdown): Back, where the show stands ("Screen 3 of 3 · all 24 shown"), Next, and Full screen. Once a batch is fully shown, Next gives way to the next step: "Draw batch N", "Start round N · prize" or "Finish the draw".
  - That step opens a confirm card ("Draw batch 2 of round 1?") along the foot of the stage, in the bar's place, so the winners stay in view. It says how many winners and how they're shown (in the console's reveal mode), who can win (the round's `eligible` count, and who that leaves out: "this round's 3 winners and 2 redrawn no-shows") and that it locks in on Draw now. The card runs the console's pre-draw check (`usePreDrawCheck`) and Draw now waits for it. Draw now sends `drawBatch` with the batch number it means, so a batch another screen drew meanwhile isn't drawn twice (409). Esc or Not yet closes it.
  - Keys and clicks only step through what's drawn: nothing but Draw now ever draws.
  - Finish the draw shows the thank-you screen ("That's the draw.") with the audit page's QR code and address, and no Live badge; Back returns from it. Stepping past the last winner of the last round shows it too.
  - Each winner screen's proof strip gives the audit page's full address on two lines, so it's never cut off.
- **Audit page:** polls the public views, and Verify checks the event in the browser with the Rust core as WebAssembly, fetching beacons from drand's relays (`audit/beacons.ts`: 8 rounds at a time, one relay each in turn and another after a failure or half a second without an answer; the rule is in [Verification](../product/verification.md#the-verifiers)). The module loads only when Verify is pressed; a browser without WebAssembly is told so and pointed at the command-line verifier. The module is 392 KB (164 KB gzipped) and the JavaScript around it 13 KB, against 33 KB for the TypeScript engine it replaced; it's a hashed asset, cached for good after the first check. A revealed batch's drand round links (↗) to drand's own copy of it; a batch waiting for its number shows the round unlinked and muted, no winners, and "Drawing in 8 s" counting down.
- **Public nav:** How it works, Pricing, Check a draw (a section of the home page) and FAQ, the current page in the text colour; the footer repeats them. Below 1000 px they fold, with Sign in (or Your events) and Start free, behind a round menu button next to the theme toggle; following a link or pressing Esc closes it.
- **Signed in or not, on the public pages:** they never call the API, so the nav decides from a flag in `localStorage` (`glassbowl-signed-in`, `auth/signedInHint.ts`): Sign in becomes **Your events** (linking to `/events`), in the bar and the phone menu. `AuthProvider` sets the flag when the account is known (sign-in, or the check on load) and clears it on sign-out, account deletion and a 401. The session cookie is `HttpOnly`, so the flag can go stale (an expired session); Your events then leads to sign-in as usual. Every lockup links to `/`, signed in or not; inside the app, the account menu's Your events leads back to the events list.
- **Page titles:** each public page has its own title (`seo/site.ts`), set as the app moves between pages without reloading (`seo/title.ts`); every other page is titled "Glassbowl".
- **Waking up:** on load the app pings `/health` until it answers, then every 10 minutes while the tab is visible. The home, pricing, how it works, FAQ, legal and not-found pages are static and never wake the API.
- **Loading and errors:** pages that load keep their shape with skeletons (`Skeleton` in `components/PageStatus.tsx`), never a spinner. An event that fails to load shows "Event unavailable" on a 404 (tenancy, so it never says whether the event exists) and "Something went wrong" on a 5xx, with the server's support reference (`details.reference`) to quote. An address that matches no page shows "Page not found".
- **Rounds after the lock:** setup closes once the list is locked in, so the console is where the owner or an operator changes rounds. Add round opens the `RoundEditor` for a new round, up to the plan's limit. At the limit the sidebar says so ("Free covers up to 3 rounds."), and Add round explains instead, to owner and operator alike, that the event's plan can't change once its list is locked in (the server refuses), so no checkout is offered. A round that hasn't started (no batch committed, not even a voided one) shows Edit beside it, which opens the editor with its settings. Edit goes away once the round's first batch is committed; a save that races a draw gets the server's 409 in the dialog, and the stream reloads the round. Void batch is there for both roles too.
- **Late random number:** when the server sets a batch aside because its random number never came (void reason `BeaconUnavailable` or `BeaconSignatureInvalid`), an open console locks the batch in again at once, naming the batch it expects (`{"batch": k}`), so two consoles can't both draw it; the one that loses gets a 409 and just shows the new lock-in.

## Design system

From the Glassbowl Penpot file ("Brand" tokens, the "1 · Components" board and, for large displays, "5 · Presenter window").

- `src/styles/tokens.css` holds every colour, space, radius and type token. Each semantic colour is `light-dark(light, dark)`, so the app follows the device's theme until the person picks one. `:root[data-theme]` pins it, and `.theme-dark` and `.theme-light` force a theme on a subtree (the sign-in brand panel, the home page's projector preview, `/design`). The projector sets its own scheme: dark, or light with `.projector--light`.
- **Theme toggle:** every top bar (the app, sign-in, the public pages, the audit page) has a sun/moon button (`theme/ThemeToggle.tsx`). The choice is saved in `localStorage` as `glassbowl-theme` and follows to other open tabs. `public/theme.js` applies it before first paint; it is an external script because the CSP forbids inline ones. With no choice saved, nothing is pinned and the device's setting applies.
- **Projector theme:** the projector is dark by default, whatever the operator's own theme. Under "Projector colours" in the console's first-batch panel, the operator can switch it to Light for a bright room. Each winner shows its name, with its public ID below in mono (the ID alone when there's no name), under a gold ball. In light, each winner sits in ink on a gold tile, because gold text on white is unreadable. The console sends the choice to the presenter over the channel and saves it per event as `glassbowl-projector-theme-<event id>`, which a reopened presenter window reads.
- Raw colours live only in `tokens.css`: a test scans the stylesheets and components for hex, colour functions and colour names. Another checks the text and background pairs the components use (listed in `tokens.test.ts`; add new ones there) against WCAG AA in both themes.
- `src/styles/components.css` and `src/components/ui/`: buttons, text field, paste box, segmented control, badges, the fingerprint chip, and the batch result, countdown and winner cards. `src/components/presenter/`: the large-display winner tile (one alone, up to three in a row, or the 5 × 2 grid; `projector.css`) and the proof strip, scaled to the viewport.
- The logo is `web/public/logo.svg`. After changing it, run `pnpm icons` to regenerate the favicon and app icons, and commit them.

## Search engines, link previews and agents

Crawlers, agents and link previews mostly don't run JavaScript, so the public pages are built as real HTML (#88). `seo/site.ts` holds what they read, from the pages' own copy and `setup/plan.ts`.

- **Pre-rendered:** home, pricing, how it works, FAQ, privacy, terms and DPA. `pnpm build` builds the app, then bundles `src/prerender.tsx` with `vite build --ssr`, and `scripts/prerender.mjs` renders each page with React's `renderToString` into a copy of the built `index.html`: `dist/pricing.html` and so on, which Pages serves at `/pricing`. The app hydrates the markup in the browser (`main.tsx`). Rendering at build time needs no new dependency and no server; the pages need no data, so nothing is lost. Code these pages render must not touch `window` or `document` outside effects (the theme store has a server snapshot, light, for this).
- **The home page** is `dist/home.html`, which `public/_redirects` serves at `/` (a rewrite, `/ /home 200`): `index.html` has to stay the app's shell, which Pages serves for every route that matches no file.
- **Each page's head:** its title, description, canonical URL (`https://glassbowl.app/…`), Open Graph and Twitter card tags with `public/og.png` (1200 × 630, generated from the logo by `pnpm icons`), and its structured data: `Organization` and `WebSite` on the home page, `SoftwareApplication` with the Free and Event Pass offers on pricing, `FAQPage` on the FAQ, built from the same constants and questions (`pages/faqQuestions.ts`) as the pages. The JSON-LD is an inline `<script type="application/ld+json">` data block, which browsers never run, so the CSP is unchanged.
- **Not indexed:** every other route (sign-in, your events, setup, the console, the presenter, the public audit pages `/v/:id`, not found, `/design`) gets the shell, whose `<meta name="robots" content="noindex">` keeps it out of search results. Audit pages stay public by link, but an organiser's event isn't found by searching its name.
- **`robots.txt`** (`public/`) lets crawlers fetch everything, so they can read the `noindex`, and points to **`sitemap.xml`**, which lists the public pages only. **`llms.txt`** describes Glassbowl for agents and links the public pages and the way to check a draw (the audit page's check, `glassbowl-verify`, the algorithm spec). The build writes both from `seo/site.ts`.
- No analytics or tracking.

## Build and deploy

```sh
just web          # dev server on :5173, calling the API at VITE_API_URL (web/.env.development)
just check-web    # oxlint, tsc, vitest, production build
```

- CI builds `web/` (`pnpm build`, output `dist`, Node from `.node-version`) after `pnpm install --frozen-lockfile` at the repository root, and once its checks pass GitHub Actions uploads `dist` to Cloudflare Pages ([Deploying the web app](../operations/deployment.md#deploying-the-web-app)).
- With no `404.html`, Pages serves `index.html` (the shell) for every route that matches no file, so client-side routes work. `_redirects` holds one rule, serving the pre-rendered home page at `/`.
- `web/public/_headers` sets the security headers, including a strict Content Security Policy: the API and drand's relays are the only other origins. It also caches the hashed assets.
- `www.glassbowl.app` redirects to `glassbowl.app` with a Cloudflare rule, outside the repo.
- Pull requests from branches of this repository get preview deployments on `pages.dev`, after CI passes, but sign-in doesn't work there: the session cookie is for `glassbowl.app`, and the API allows only that origin.
