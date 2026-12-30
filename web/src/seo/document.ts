import type { RouteAssets } from '../routeChunks'
import { pageUrl, PREVIEW_IMAGE, type PublicPage, SITE_NAME, SITE_URL } from './site'

/** Builds a public page's HTML from the app's shell (``dist/index.html``) at build time. */

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/** JSON for a ``<script type="application/ld+json">`` block: ``<`` escaped, so no string in it can
 * close the element. */
export const jsonLdText = (data: unknown) => JSON.stringify(data).replaceAll('<', '\\u003c')

/** The page's own head: title, description, canonical URL, Open Graph and Twitter card, and its
 * structured data. The JSON-LD is a data block, not a script: browsers never run it, so the CSP's
 * ``script-src 'self'`` (no inline scripts) doesn't apply to it and stays as it is. */
export function headTags(page: PublicPage): string {
  const url = pageUrl(page)
  const title = escapeHtml(page.title)
  const description = escapeHtml(page.description)
  const image = `${SITE_URL}${PREVIEW_IMAGE.path}`
  const tags = [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}" />`,
    `<link rel="canonical" href="${url}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${image}" />`,
    `<meta property="og:image:width" content="${PREVIEW_IMAGE.width}" />`,
    `<meta property="og:image:height" content="${PREVIEW_IMAGE.height}" />`,
    `<meta property="og:image:alt" content="${escapeHtml(PREVIEW_IMAGE.alt)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  ]
  if (page.jsonLd) tags.push(`<script type="application/ld+json">${jsonLdText(page.jsonLd)}</script>`)
  return tags.map((tag) => `    ${tag}`).join('\n')
}

/** What the shell says for every route, which a public page replaces: the generic description and
 * title, and ``noindex`` with the comment that explains it. */
const SHELL_HEAD =
  /\s*<meta name="description"[^>]*>|\s*<!-- The shell[\s\S]*?-->|\s*<meta name="robots"[^>]*>|\s*<title>[^<]*<\/title>/g
const ROOT = '<div id="root"></div>'

/** Links for the page's own code, which the shell doesn't have (#126): each page is a lazy chunk,
 * and its CSS comes with it. The stylesheets, so the page shows styled before any JavaScript runs;
 * the scripts preloaded, so the page's chunk downloads alongside the entry, not after it. Vite's
 * loader skips a stylesheet that's already linked. Same-origin ``/assets/`` files: the CSP is
 * unchanged. */
export function assetTags(shell: string, assets: RouteAssets): string {
  const fresh = (href: string) => !shell.includes(`"${href}"`)
  return [
    ...assets.styles.filter(fresh).map((href) => `<link rel="stylesheet" crossorigin href="${escapeHtml(href)}" />`),
    ...assets.scripts.filter(fresh).map((href) => `<link rel="modulepreload" crossorigin href="${escapeHtml(href)}" />`),
  ]
    .map((tag) => `    ${tag}`)
    .join('\n')
}

/** The shell with the page's head in place of its generic title, description and ``noindex``,
 * links for the page's own chunk (``assets``), and ``markup`` (the page rendered to HTML) inside
 * ``#root``, where the app hydrates it. */
export function pageDocument(shell: string, page: PublicPage, markup: string, assets: RouteAssets): string {
  if (!shell.includes(ROOT) || !shell.includes('</head>')) throw new Error('the shell has no #root or </head>')
  const head = [assetTags(shell, assets), headTags(page)].filter(Boolean).join('\n')
  return shell
    .replace(SHELL_HEAD, '')
    // Replacer functions, so a ``$`` in the copy (``$9``) is never read as a replacement pattern.
    .replace(/\s*<\/head>/, () => `\n${head}\n  </head>`)
    .replace(ROOT, () => `<div id="root">${markup}</div>`)
}
