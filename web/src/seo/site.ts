import { FAQ_GROUPS } from '../pages/faqQuestions'
import { SOURCES } from '../pages/sources'
import {
  CONTACT,
  EVENT_PASS_ENTRIES,
  EVENT_PASS_PRICE,
  FREE_ENTRIES,
  FREE_LIVE_EVENTS,
  FREE_ROUNDS,
} from '../setup/plan'
import { SITE_URL } from './siteUrl'

export { SITE_URL }

/** What search engines, link previews and agents read about the public pages (#88): each page's
 * title, description and structured data, the sitemap and ``/llms.txt``. The build pre-renders
 * these pages (``src/prerender.tsx``); every other route is served the app's shell, which says
 * ``noindex``. Copy here comes from the pages and ``setup/plan.ts``, so it can't drift from them. */
export const SITE_NAME = 'Glassbowl'

/** The link preview image (1200 × 630), generated from the logo by ``pnpm icons``. */
export const PREVIEW_IMAGE = { path: '/og.png', width: 1200, height: 630, alt: 'The Glassbowl logo' }

const count = (n: number) => n.toLocaleString('en-US')

export type JsonLd = Record<string, unknown>

export type PublicPage = {
  /** The route, as ``routes.tsx`` declares it. */
  path: string
  /** The pre-rendered file in ``dist``. Pages serves ``pricing.html`` at ``/pricing``; the home
   * page can't be ``index.html``, which is the app's shell for every other route, so ``_redirects``
   * rewrites ``/`` to ``home.html``. */
  file: string
  title: string
  description: string
  /** Structured data (schema.org), written into the page as a JSON-LD data block. */
  jsonLd?: JsonLd
}

const ORGANIZATION: JsonLd = {
  '@type': 'Organization',
  '@id': `${SITE_URL}/#organization`,
  name: SITE_NAME,
  url: `${SITE_URL}/`,
  logo: `${SITE_URL}/icon-512.png`,
  email: CONTACT,
  sameAs: [SOURCES.repo],
}

const WEBSITE: JsonLd = {
  '@type': 'WebSite',
  '@id': `${SITE_URL}/#website`,
  name: SITE_NAME,
  url: `${SITE_URL}/`,
  publisher: { '@id': `${SITE_URL}/#organization` },
}

/** The plans as offers, from the same constants as the pricing page. "Larger events" is coming
 * soon, so it isn't offered. */
export function softwareApplication(): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: SITE_NAME,
    url: `${SITE_URL}/`,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    description: `Multi-round raffle draws for events, drawn from drand quicknet's public random numbers, so anyone can check every draw for free.`,
    offers: [
      {
        '@type': 'Offer',
        name: 'Free',
        price: '0',
        priceCurrency: 'USD',
        description: `Up to ${count(FREE_ENTRIES)} entries, up to ${FREE_ROUNDS} rounds, ${FREE_LIVE_EVENTS} live events at a time.`,
        url: `${SITE_URL}/pricing`,
      },
      {
        '@type': 'Offer',
        name: 'Event Pass',
        price: EVENT_PASS_PRICE.replace('$', ''),
        priceCurrency: 'USD',
        description: `One event, up to ${count(EVENT_PASS_ENTRIES)} entries, unlimited rounds. Paid once, no subscription.`,
        url: `${SITE_URL}/pricing`,
      },
    ],
  }
}

/** Every question on the FAQ page, with its answer as the page shows it. */
export function faqPage(): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQ_GROUPS.flatMap((group) =>
      group.questions.map(({ question, answer }) => ({
        '@type': 'Question',
        name: question,
        acceptedAnswer: { '@type': 'Answer', text: answer },
      })),
    ),
  }
}

export const PUBLIC_PAGES: PublicPage[] = [
  {
    path: '/',
    file: 'home.html',
    title: 'Glassbowl · Raffle draws everyone can check',
    description: `Run every round of your raffle from one screen. Winners are drawn in batches from a public random number, shown on the projector, and anyone can check the draw on their phone. Free up to ${count(FREE_ENTRIES)} entries.`,
    jsonLd: { '@context': 'https://schema.org', '@graph': [ORGANIZATION, WEBSITE] },
  },
  {
    path: '/pricing',
    file: 'pricing.html',
    title: 'Pricing · Glassbowl',
    description: `Pay per event. Free up to ${count(FREE_ENTRIES)} entries and ${FREE_ROUNDS} rounds; an Event Pass is ${EVENT_PASS_PRICE} per event for up to ${count(EVENT_PASS_ENTRIES)} entries. Checking a draw is never paywalled.`,
    jsonLd: softwareApplication(),
  },
  {
    path: '/how-it-works',
    file: 'how-it-works.html',
    title: 'How the draw works · Glassbowl',
    description:
      'How Glassbowl picks its winners in five plain steps: the list is locked in, each batch is locked in before its random number from drand exists, and anyone can re-run the draw.',
  },
  {
    path: '/faq',
    file: 'faq.html',
    title: 'FAQ · Glassbowl',
    description:
      'Short answers about the draw and checking one: where the random number comes from, redraws, voids, and why nobody can know the winners in advance.',
    jsonLd: faqPage(),
  },
  {
    path: '/privacy',
    file: 'privacy.html',
    title: 'Privacy notice · Glassbowl',
    description: 'What Glassbowl keeps about you, why, for how long, and what you can do about it.',
  },
  {
    path: '/terms',
    file: 'terms.html',
    title: 'Terms of use · Glassbowl',
    description: 'The rules for using Glassbowl. By creating an account or running a draw, you agree to them.',
  },
  {
    path: '/dpa',
    file: 'dpa.html',
    title: 'Data processing terms · Glassbowl',
    description:
      'How Glassbowl handles the entry lists organisers upload: organisers are the controllers of their lists, Glassbowl their processor.',
  },
]

/** The page for ``path``, if it's one of the public pages. */
export const publicPage = (path: string) => PUBLIC_PAGES.find((page) => page.path === path)

export const pageUrl = (page: PublicPage) => `${SITE_URL}${page.path === '/' ? '/' : page.path}`

/** ``/sitemap.xml``: the public pages only. */
export function sitemap(): string {
  const urls = PUBLIC_PAGES.map((page) => `  <url><loc>${pageUrl(page)}</loc></url>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`
}

/** ``/llms.txt`` (llmstxt.org): Glassbowl in plain words for agents, with the public pages and
 * the way to check a draw. */
export function llmsTxt(): string {
  const name = (page: PublicPage) => (page.path === '/' ? 'Home' : page.title.replace(' · Glassbowl', ''))
  const link = (page: PublicPage) => `- [${name(page)}](${pageUrl(page)}): ${page.description}`
  return `# Glassbowl

> Glassbowl is a hosted tool for organisers to run multi-round raffle draws at their events. Each batch of winners is locked in before its random number exists; the number comes from drand quicknet, a public randomness beacon, and the winners follow from it deterministically, so anyone can re-run any draw and get the same winners. Checking a draw is free on every plan.

- Free: up to ${count(FREE_ENTRIES)} entries per event, up to ${FREE_ROUNDS} rounds, ${FREE_LIVE_EVENTS} live free events at a time.
- Event Pass: ${EVENT_PASS_PRICE} per event, paid once, up to ${count(EVENT_PASS_ENTRIES)} entries. Larger events aren't offered yet.
- Each event has a public record (its audit page, linked from the projector's QR code) listing every round, batch, redraw and void.
- Contact: ${CONTACT}

## Pages

${PUBLIC_PAGES.map(link).join('\n')}

## Checking a Glassbowl draw

- On the event's public record (the QR code on the projector), press "Check every batch on this device": the browser re-runs every draw, fetching the random numbers from drand and checking drand's signatures.
- [glassbowl-verify](${SOURCES.checker}): the command-line verifier. Download the event's audit bundle from its public record and run \`glassbowl-verify bundle.json\`.
- [The draw algorithm, glassbowl-draw/v1](${SOURCES.spec}): the specification for third-party verifiers.
- [Test vectors](${SOURCES.vectors}): the shared cases every implementation must pass.
- [Source code](${SOURCES.repo})
- [drand](${SOURCES.drand}): the source of the random numbers.
`
}
