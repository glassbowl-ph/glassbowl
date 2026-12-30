import type { Manifest } from 'vite'

import { PUBLIC_PAGES } from './seo/site'

/**
 * Which code each route downloads, read from the client build's manifest
 * (``dist/.vite/manifest.json``) at build time (#126). The pre-render links each page's own chunk
 * and CSS from it, and ``scripts/prerender.mjs`` fails the build when a light route can reach the
 * console, presenter or setup code, and prints what each route weighs.
 *
 * Pure: no Node APIs, so the type check and the tests cover it.
 */

/** The manifest's key for the entry: the shell, ``index.html``. */
export const ENTRY = 'index.html'

/** Each route's lazy modules, outermost first, as ``routes.tsx`` loads them. Keep in step. */
export const ROUTE_MODULES: Record<string, readonly string[]> = {
  '/': ['src/pages/Home.tsx'],
  '/pricing': ['src/pages/Pricing.tsx'],
  '/how-it-works': ['src/pages/HowItWorks.tsx'],
  '/check': ['src/pages/Check.tsx'],
  '/faq': ['src/pages/Faq.tsx'],
  '/privacy': ['src/pages/legal/Privacy.tsx'],
  '/terms': ['src/pages/legal/Terms.tsx'],
  '/dpa': ['src/pages/legal/Dpa.tsx'],
  '/v/:eventId': ['src/audit/AuditPage.tsx'],
  '/sign-in': ['src/pages/SignIn.tsx'],
  '/events': ['src/layouts/AppLayout.tsx', 'src/pages/Events.tsx'],
  '/events/new': ['src/layouts/AppLayout.tsx', 'src/setup/DetailsStep.tsx'],
  '/events/:eventId': ['src/layouts/AppLayout.tsx', 'src/events/EventPage.tsx'],
  '/events/:eventId/console': ['src/layouts/AppLayout.tsx', 'src/console/ConsolePage.tsx'],
  '/events/:eventId/present': ['src/presenter/PresenterPage.tsx'],
  '/events/:eventId/setup/details': [
    'src/layouts/AppLayout.tsx',
    'src/setup/SetupLayout.tsx',
    'src/setup/DetailsStep.tsx',
  ],
}

/** The routes a phone at an event or a visitor opens: the pre-rendered pages and the public record. */
export const LIGHT_ROUTES: readonly string[] = [...PUBLIC_PAGES.map((page) => page.path), '/v/:eventId']

/** The organiser's heavy code, which no light route may download. */
export const HEAVY_MODULES: readonly string[] = [
  'src/console/ConsolePage.tsx',
  'src/presenter/PresenterPage.tsx',
  'src/setup/SetupLayout.tsx',
  'src/setup/DetailsStep.tsx',
  'src/setup/EntriesStep.tsx',
  'src/setup/ColumnsStep.tsx',
  'src/setup/CheckStep.tsx',
  'src/setup/RoundsStep.tsx',
  'src/setup/LockStep.tsx',
]

/** The routes that show the bowl, and the routes that must not download it. */
const BOWL_ROUTES = ['/', '/v/:eventId']
const NO_BOWL_ROUTES = ['/check', '/pricing', '/faq', '/privacy', '/terms', '/dpa']

export type RouteAssets = { scripts: string[]; styles: string[] }

/** The scripts and stylesheets ``modules`` load, as URLs (``/assets/…``): their chunks and every
 * chunk those import statically, with their CSS. Dynamic imports are left out: they load later,
 * if at all. Throws for a module the build doesn't know. */
export function routeAssets(manifest: Manifest, modules: readonly string[]): RouteAssets {
  const scripts = new Set<string>()
  const styles = new Set<string>()
  const visit = (key: string) => {
    const chunk = manifest[key]
    if (!chunk) throw new Error(`${key} is not in the build's manifest`)
    const file = `/${chunk.file}`
    if (scripts.has(file)) return
    scripts.add(file)
    for (const css of chunk.css ?? []) styles.add(`/${css}`)
    for (const imported of chunk.imports ?? []) visit(imported)
  }
  modules.forEach(visit)
  return { scripts: [...scripts], styles: [...styles] }
}

export type RouteChunks = { path: string; files: string[] }

/** Every circle of chunks importing each other, as ``a -> b -> a``. A circle can run a module
 * before one it needs, which then finds that module's exports undefined. */
export function importCircles(manifest: Manifest): string[] {
  const circles: string[] = []
  const state = new Map<string, 'open' | 'done'>()
  const path: string[] = []
  const visit = (key: string) => {
    state.set(key, 'open')
    path.push(key)
    for (const imported of manifest[key]?.imports ?? []) {
      if (state.get(imported) === 'open') circles.push([...path.slice(path.indexOf(imported)), imported].join(' -> '))
      else if (!state.has(imported)) visit(imported)
    }
    path.pop()
    state.set(key, 'done')
  }
  for (const key of Object.keys(manifest)) if (!state.has(key)) visit(key)
  return circles
}

/** What each route downloads (the entry's code and its own), and every broken rule: a light route
 * or the entry reaching heavy code, the entry or a page without a bowl (/check, pricing, the FAQ, the legal pages) reaching the bowl, the bowl missing from
 * the routes that show it (so it isn't in its own chunk), or chunks importing each other. */
export function routeChunkReport(manifest: Manifest): { routes: RouteChunks[]; errors: string[] } {
  const filesOf = (modules: readonly string[]) => {
    const { scripts, styles } = routeAssets(manifest, [ENTRY, ...modules])
    return [...scripts, ...styles]
  }
  const routes: RouteChunks[] = [
    { path: 'entry', files: filesOf([]) },
    ...Object.entries(ROUTE_MODULES).map(([path, modules]) => ({ path, files: filesOf(modules) })),
  ]
  const filesAt = (path: string) => {
    const route = routes.find((r) => r.path === path)
    if (!route) throw new Error(`no modules listed for ${path} in ROUTE_MODULES`)
    return route.files
  }
  const heavy = HEAVY_MODULES.map((module) => {
    const chunk = manifest[module]
    if (!chunk) throw new Error(`${module} is not in the build's manifest`)
    return { module, file: `/${chunk.file}` }
  })
  const bowl = Object.values(manifest).find((chunk) => chunk.name === 'bowl' && chunk.file.endsWith('.js'))

  const errors: string[] = []
  for (const path of ['entry', ...LIGHT_ROUTES]) {
    const files = filesAt(path)
    for (const { module, file } of heavy) if (files.includes(file)) errors.push(`${path} downloads ${module} (${file})`)
  }
  if (!bowl) errors.push('no bowl chunk in the build')
  else {
    const file = `/${bowl.file}`
    for (const path of ['entry', ...NO_BOWL_ROUTES])
      if (filesAt(path).includes(file)) errors.push(`${path} downloads the bowl (${file})`)
    for (const path of BOWL_ROUTES)
      if (!filesAt(path).includes(file)) errors.push(`${path} shows the bowl but doesn't load the bowl chunk`)
  }
  for (const circle of importCircles(manifest)) errors.push(`chunks import each other: ${circle}`)
  return { routes, errors }
}
