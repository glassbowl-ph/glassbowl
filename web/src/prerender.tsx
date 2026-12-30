import type { ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { StaticRouter } from 'react-router'
import type { Manifest } from 'vite'

import { Root } from './layouts/Root'
import { Check } from './pages/Check'
import { Faq } from './pages/Faq'
import { Home } from './pages/Home'
import { HowItWorks } from './pages/HowItWorks'
import { Dpa } from './pages/legal/Dpa'
import { Privacy } from './pages/legal/Privacy'
import { Terms } from './pages/legal/Terms'
import { Pricing } from './pages/Pricing'
import { ROUTE_MODULES, routeAssets } from './routeChunks'
import { pageDocument } from './seo/document'
import { llmsTxt, PUBLIC_PAGES, type PublicPage, sitemap } from './seo/site'

/**
 * The build's pre-render step (#88): ``vite build --ssr`` bundles this file, and
 * ``scripts/prerender.mjs`` calls ``prerender`` to write each public page as real HTML, so
 * crawlers, agents and link previews that don't run JavaScript read the page, then the app
 * hydrates it in the browser.
 *
 * Why this way: the public pages are static (no account, no server, no data), so rendering them
 * once at build time with React's own ``renderToString`` and react-router's ``StaticRouter`` is
 * enough. It needs no new dependency (a pre-render plugin would bring a headless browser or a
 * framework), no server at runtime, and leaves the SPA, Cloudflare Pages and the CSP as they are.
 */
const ELEMENTS: Record<string, ReactNode> = {
  '/': <Home />,
  '/pricing': <Pricing />,
  '/how-it-works': <HowItWorks />,
  '/check': <Check />,
  '/faq': <Faq />,
  '/privacy': <Privacy />,
  '/terms': <Terms />,
  '/dpa': <Dpa />,
}

/** The page rendered to HTML, as the app renders it at ``page.path``: in ``Root``, as the route
 * tree puts it, so the markup matches what hydrates. */
export function renderPage(page: PublicPage): string {
  const element = ELEMENTS[page.path]
  if (!element) throw new Error(`no element to pre-render for ${page.path}`)
  return renderToString(
    <StaticRouter location={page.path}>
      <Root>{element}</Root>
    </StaticRouter>,
  )
}

/** The scripts and stylesheets of ``page``'s own lazy chunk, from the client build's manifest. */
function pageAssets(manifest: Manifest, page: PublicPage) {
  const modules = ROUTE_MODULES[page.path]
  if (!modules) throw new Error(`no modules listed for ${page.path} in ROUTE_MODULES`)
  return routeAssets(manifest, modules)
}

/** Every file the pre-render writes into ``dist``, by name, from the built shell and the client
 * build's manifest (``dist/.vite/manifest.json``). */
export function prerender(shell: string, manifest: Manifest): Record<string, string> {
  const files: Record<string, string> = { 'sitemap.xml': sitemap(), 'llms.txt': llmsTxt() }
  for (const page of PUBLIC_PAGES)
    files[page.file] = pageDocument(shell, page, renderPage(page), pageAssets(manifest, page))
  return files
}

// For scripts/prerender.mjs, which checks the build's chunks with it.
export { routeChunkReport } from './routeChunks'
