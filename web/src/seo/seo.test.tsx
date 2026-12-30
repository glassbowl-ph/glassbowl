import { act, cleanup, render, screen, within } from '@testing-library/react'
import { hydrateRoot } from 'react-dom/client'
import { matchRoutes, RouterProvider } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'

import shell from '../../index.html?raw'
import headers from '../../public/_headers?raw'
import redirects from '../../public/_redirects?raw'
import robots from '../../public/robots.txt?raw'
import { FAQ_GROUPS } from '../pages/faqQuestions'
import { prerender, renderPage } from '../prerender'
import { ROUTE_MODULES } from '../routeChunks'
import { routes } from '../routes'
import { routerAt } from '../test/router'
import { EVENT_PASS_ENTRIES, FREE_ENTRIES } from '../setup/plan'
import { faqPage, PUBLIC_PAGES, type PublicPage, publicPage, SITE_URL, softwareApplication } from './site'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** A pre-rendered file, parsed as a browser (or crawler) would read it. */
function parse(html: string) {
  return new DOMParser().parseFromString(html, 'text/html')
}

/** A client build's manifest, made up: each pre-rendered page's chunk with its own CSS, all
 * importing one shared chunk. */
const chunkName = (path: string) => (path === '/' ? 'home' : path.slice(1))
const manifest = Object.fromEntries([
  ['_shared.js', { file: 'assets/shared-test.js' }],
  ...PUBLIC_PAGES.map((page) => [
    ROUTE_MODULES[page.path][0],
    {
      file: `assets/${chunkName(page.path)}-test.js`,
      css: [`assets/${chunkName(page.path)}-test.css`],
      imports: ['_shared.js'],
      isDynamicEntry: true,
    },
  ]),
])

const files = prerender(shell, manifest)

test('the shell, served for every route not pre-rendered, says noindex', () => {
  const doc = parse(shell)
  expect(doc.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex')
})

test.each(PUBLIC_PAGES)('$path is pre-rendered with its content, title, description and canonical URL', (page) => {
  // A real route of the app, not the catch-all "not found".
  expect(matchRoutes(routes, page.path)?.at(-1)?.route.path).toBe(page.path)
  const doc = parse(files[page.file])
  expect(doc.title).toBe(page.title)
  expect(doc.querySelectorAll('title')).toHaveLength(1)
  expect(doc.querySelectorAll('meta[name="description"]')).toHaveLength(1)
  expect(doc.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(page.description)
  expect(doc.querySelector('meta[name="robots"]')).toBeNull()
  const url = `${SITE_URL}${page.path}`
  expect(doc.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(url)
  expect(doc.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(url)
  expect(doc.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe(page.title)
  expect(doc.querySelector('meta[property="og:image"]')?.getAttribute('content')).toBe(`${SITE_URL}/og.png`)
  expect(doc.querySelector('meta[name="twitter:card"]')?.getAttribute('content')).toBe('summary_large_image')
  // The page itself, with its one heading, readable without JavaScript.
  expect(doc.querySelectorAll('#root h1')).toHaveLength(1)
  expect(doc.querySelectorAll('#root main')).toHaveLength(1)
  // The skip link comes first, and jumps to that main.
  expect(doc.querySelector('#root > a:first-child')?.getAttribute('href')).toBe('#main')
  expect(doc.querySelector('#root main')?.id).toBe('main')
  // The app still loads, to hydrate it.
  expect(doc.querySelector('script[type="module"]')).not.toBeNull()
})

test.each(PUBLIC_PAGES)('$path links its own chunk, styles and all, from /assets/', (page) => {
  const doc = parse(files[page.file])
  const name = chunkName(page.path)
  const hrefs = (rel: string) => [...doc.querySelectorAll(`head link[rel="${rel}"]`)].map((link) => link.getAttribute('href'))
  // Styled before any JavaScript runs, and the page's code fetched alongside the entry.
  expect(hrefs('stylesheet')).toEqual([`/assets/${name}-test.css`])
  expect(hrefs('modulepreload')).toEqual([`/assets/${name}-test.js`, '/assets/shared-test.js'])
  for (const link of doc.querySelectorAll('head link[rel="stylesheet"], head link[rel="modulepreload"]'))
    expect(link.hasAttribute('crossorigin')).toBe(true)
})

test('a chunk the shell already links is not linked twice', () => {
  const built = `${shell.replace('</head>', '<link rel="modulepreload" crossorigin href="/assets/shared-test.js">\n</head>')}`
  const doc = parse(prerender(built, manifest)['home.html'])
  expect(doc.querySelectorAll('link[href="/assets/shared-test.js"]')).toHaveLength(1)
})

test('no pre-rendered page has an inline script the CSP would block: JSON-LD is a data block', () => {
  for (const page of PUBLIC_PAGES) {
    const scripts = [...parse(files[page.file]).querySelectorAll('script:not([src])')]
    for (const script of scripts) expect(script.getAttribute('type')).toBe('application/ld+json')
    expect(scripts).toHaveLength(page.jsonLd ? 1 : 0)
    if (page.jsonLd) expect(JSON.parse(scripts[0].textContent ?? '')).toEqual(page.jsonLd)
  }
  // The CSP allows scripts from the site only, and compiling WebAssembly (the Verify button's
  // verifier), never eval or inline scripts.
  expect(headers).toMatch(/Content-Security-Policy: default-src 'self';/)
  expect(/script-src ([^;]+);/.exec(headers)?.[1]?.split(' ')).toEqual(["'self'", "'wasm-unsafe-eval'"])
  expect(headers).not.toMatch(/unsafe-inline|'unsafe-eval'/)
})

test('the check page is pre-rendered with its record link field and the QR code way, and no camera', () => {
  const doc = parse(files['check.html'])
  expect(doc.querySelector('#root h1')?.textContent).toBe('Find an event’s public record')
  expect(doc.querySelector('#root form input[placeholder="https://glassbowl.app/v/…"]')).not.toBeNull()
  expect(doc.querySelector('#root .scan-qr')?.textContent).toContain('At the event?')
  expect(doc.querySelector('#root video')).toBeNull()
  // The nav marks it as the current page, before the app hydrates.
  expect(doc.querySelector('#root .public-nav__links a[aria-current="page"]')?.getAttribute('href')).toBe('/check')
})

test('the home page carries Organization and WebSite data', () => {
  const graph = publicPage('/')?.jsonLd?.['@graph'] as { '@type': string }[]
  expect(graph.map((node) => node['@type'])).toEqual(['Organization', 'WebSite'])
})

test('the offers in the pricing data match the pricing page', async () => {
  render(<RouterProvider router={await routerAt('/pricing')} />)
  const offers = softwareApplication().offers as { name: string; price: string; priceCurrency: string }[]
  expect(offers.map(({ name, price, priceCurrency }) => [name, price, priceCurrency])).toEqual([
    ['Free', '0', 'USD'],
    ['Event Pass', '9', 'USD'],
  ])
  const plans = within(screen.getByRole('list', { name: 'Plans' }))
  for (const offer of offers) {
    expect(plans.getByRole('heading', { name: offer.name, level: 2 })).toBeDefined()
    expect(plans.getByText(`$${offer.price}`)).toBeDefined()
  }
  // Free's limit is said beside its price, the Event Pass's in its list.
  expect(plans.getByText(`up to ${FREE_ENTRIES.toLocaleString('en-US')} entries`)).toBeDefined()
  expect(plans.getByText(`Up to ${EVENT_PASS_ENTRIES.toLocaleString('en-US')} entries`)).toBeDefined()
})

test('the FAQ data holds every question and answer the FAQ page shows', async () => {
  render(<RouterProvider router={await routerAt('/faq')} />)
  const shown = [...document.querySelectorAll('.faq-item')].map((item) => [
    item.querySelector('summary')?.textContent,
    item.querySelector('.faq-item__answer p')?.textContent,
  ])
  const data = (faqPage().mainEntity as { name: string; acceptedAnswer: { text: string } }[]).map((q) => [
    q.name,
    q.acceptedAnswer.text,
  ])
  expect(data).toEqual(shown)
  expect(data).toHaveLength(FAQ_GROUPS.flatMap((group) => group.questions).length)
})

/** Hydrates ``page``'s pre-rendered markup at ``at`` in a browser whose media queries in
 * ``matching`` match, with the router built as ``main.tsx`` builds it (the page's lazy route
 * loaded first). Returns the recoverable errors (mismatches) React reported, the warnings logged
 * and the markup's own ``h1``. */
async function hydrate(page: PublicPage, matching: string[], at = page.path) {
  // Rendered first, as at build time: no media query matches there.
  const markup = renderPage(page)
  vi.stubGlobal('fetch', vi.fn())
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: matching.includes(query),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  const container = document.createElement('div')
  container.innerHTML = markup
  document.body.append(container)
  const prerenderedH1 = container.querySelector('h1')?.textContent
  const warn = vi.spyOn(console, 'warn')
  const onRecoverableError = vi.fn()
  const router = await routerAt(at)
  const root = await act(async () => hydrateRoot(container, <RouterProvider router={router} />, { onRecoverableError }))
  const unmount = () => {
    act(() => root.unmount())
    container.remove()
    warn.mockRestore()
  }
  return { container, onRecoverableError, warn, prerenderedH1, unmount }
}

/** No mismatch, no fallback in between (react-router warns when it would render one), and the
 * pre-rendered heading still there: the page hydrated in place, with no flash (#126). */
function expectHydratedInPlace({ container, onRecoverableError, warn, prerenderedH1 }: Awaited<ReturnType<typeof hydrate>>) {
  expect(onRecoverableError).not.toHaveBeenCalled()
  expect(warn.mock.calls.flat().join(' ')).not.toMatch(/HydrateFallback/)
  expect(prerenderedH1).toBeTruthy()
  expect(container.querySelector('h1')?.textContent).toBe(prerenderedH1)
}

const DARK = '(prefers-color-scheme: dark)'
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

test.each(PUBLIC_PAGES)('$path hydrates in place, without a mismatch or a fallback', async (page) => {
  const hydrated = await hydrate(page, [DARK])
  const { container, unmount } = hydrated
  expectHydratedInPlace(hydrated)
  // Then the device's theme, known only in the browser, takes over.
  expect(container.querySelector('[aria-label="Switch to light theme"]')).not.toBeNull()
  unmount()
})

test.each(PUBLIC_PAGES)('$path hydrates without a mismatch for someone who prefers reduced motion', async (page) => {
  const hydrated = await hydrate(page, [DARK, REDUCED_MOTION])
  const { container, unmount } = hydrated
  expectHydratedInPlace(hydrated)
  // Then the home page's demo draw stands still, with nothing to play or pause.
  expect(container.querySelector('.home-demo__control')).toBeNull()
  unmount()
})

test('the home page also hydrates at /home, where Pages serves home.html as well', async () => {
  expect(matchRoutes(routes, '/home')?.at(-1)?.route.path).toBe('/home')
  const home = publicPage('/') as PublicPage
  const hydrated = await hydrate(home, [], '/home')
  const { container, unmount } = hydrated
  expectHydratedInPlace(hydrated)
  expect(container.querySelector('h1')?.textContent).toBe(parse(files['home.html']).querySelector('#root h1')?.textContent)
  // Its canonical URL stays /.
  expect(parse(files['home.html']).querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(`${SITE_URL}/`)
  unmount()
})

test('no pre-rendered page has a style attribute, which the CSP would drop', () => {
  expect(headers).toMatch(/style-src 'self'[;\s]/)
  for (const page of PUBLIC_PAGES) expect(files[page.file]).not.toContain(' style="')
})

test('robots.txt, sitemap.xml and llms.txt list the public pages and nothing else', () => {
  expect(robots).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`)
  const locs = [...files['sitemap.xml'].matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  expect(locs).toEqual(PUBLIC_PAGES.map((page) => `${SITE_URL}${page.path}`))
  const llms = files['llms.txt']
  for (const page of PUBLIC_PAGES) expect(llms).toContain(`(${SITE_URL}${page.path})`)
  expect(llms).toContain('spec/glassbowl-draw-v1.md')
  expect(llms).toContain('crates/glassbowl-verify')
  expect(llms).toContain('drand quicknet')
  expect(llms).not.toMatch(/\/events|\/v\//)
})

test('the home page is served at / from its own file, leaving index.html the shell', () => {
  expect(publicPage('/')?.file).toBe('home.html')
  expect(redirects).toMatch(/^\/\s+\/home\s+200$/m)
})
