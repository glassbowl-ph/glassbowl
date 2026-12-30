import { matchRoutes } from 'react-router'
import type { Manifest } from 'vite'
import { expect, test } from 'vitest'

import { ENTRY, HEAVY_MODULES, LIGHT_ROUTES, ROUTE_MODULES, routeAssets, routeChunkReport } from './routeChunks'
import { routes } from './routes'
import { PUBLIC_PAGES } from './seo/site'

type Chunk = Manifest[string]

/** A build's manifest, made up: every route's modules and the heavy ones get a chunk of their own,
 * then ``chunks`` adds to or replaces them. */
function manifest(chunks: Record<string, Partial<Chunk>> = {}): Manifest {
  const built: Manifest = {}
  const add = (key: string, chunk: Partial<Chunk>) => {
    const name = key.split('/').at(-1)?.replace(/\.\w+$/, '') ?? key
    const defaults: Chunk = { file: `assets/${name}-hash.js`, src: key, name }
    built[key] = { ...defaults, ...built[key], ...chunk }
  }
  add(ENTRY, { isEntry: true, imports: ['_react.js'], css: ['assets/index.css'] })
  add('_react.js', { file: 'assets/react.js' })
  add('_bowl.js', { file: 'assets/bowl.js', name: 'bowl', css: ['assets/bowl.css'] })
  for (const modules of Object.values(ROUTE_MODULES)) for (const module of modules) add(module, { isDynamicEntry: true })
  for (const module of HEAVY_MODULES) add(module, { isDynamicEntry: true })
  add('src/pages/Home.tsx', { imports: ['_bowl.js'], css: ['assets/Home.css'] })
  add('src/audit/AuditPage.tsx', { imports: ['_bowl.js'] })
  for (const [key, chunk] of Object.entries(chunks)) add(key, chunk)
  return built
}

const filesAt = (report: ReturnType<typeof routeChunkReport>, path: string) =>
  report.routes.find((route) => route.path === path)?.files

test('a route loads its chunk and what that imports statically, with their CSS, but not its dynamic imports', () => {
  const built = manifest({ 'src/pages/Home.tsx': { imports: ['_bowl.js'], dynamicImports: ['src/console/ConsolePage.tsx'], css: ['assets/Home.css'] } })
  expect(routeAssets(built, ['src/pages/Home.tsx'])).toEqual({
    scripts: ['/assets/Home-hash.js', '/assets/bowl.js'],
    styles: ['/assets/Home.css', '/assets/bowl.css'],
  })
})

test('a module the build does not know is an error', () => {
  expect(() => routeAssets(manifest(), ['src/pages/Gone.tsx'])).toThrow(/not in the build's manifest/)
})

test('a clean build breaks no rule, and each route counts the entry with its own code', () => {
  const report = routeChunkReport(manifest())
  expect(report.errors).toEqual([])
  expect(filesAt(report, 'entry')).toEqual(['/assets/index-hash.js', '/assets/react.js', '/assets/index.css'])
  expect(filesAt(report, '/')).toEqual([
    '/assets/index-hash.js',
    '/assets/react.js',
    '/assets/Home-hash.js',
    '/assets/bowl.js',
    '/assets/index.css',
    '/assets/Home.css',
    '/assets/bowl.css',
  ])
})

test('a light route that reaches the console is an error', () => {
  const report = routeChunkReport(manifest({ 'src/pages/Check.tsx': { imports: ['src/console/ConsolePage.tsx'] } }))
  expect(report.errors).toEqual(['/check downloads src/console/ConsolePage.tsx (/assets/ConsolePage-hash.js)'])
})

test('the entry reaching setup code is an error for every light route too', () => {
  const report = routeChunkReport(manifest({ [ENTRY]: { imports: ['_react.js', 'src/setup/LockStep.tsx'] } }))
  expect(report.errors).toContain('entry downloads src/setup/LockStep.tsx (/assets/LockStep-hash.js)')
  expect(report.errors).toContain('/v/:eventId downloads src/setup/LockStep.tsx (/assets/LockStep-hash.js)')
})

test('/check reaching the bowl is an error', () => {
  const report = routeChunkReport(manifest({ 'src/pages/Check.tsx': { imports: ['_bowl.js'] } }))
  expect(report.errors).toEqual(['/check downloads the bowl (/assets/bowl.js)'])
})

test('the bowl missing from home or the record, or from the build, is an error', () => {
  expect(routeChunkReport(manifest({ 'src/pages/Home.tsx': { imports: [] } })).errors).toEqual([
    "/ shows the bowl but doesn't load the bowl chunk",
  ])
  const built = manifest()
  delete built['_bowl.js']
  for (const key of ['src/pages/Home.tsx', 'src/audit/AuditPage.tsx']) built[key] = { ...built[key], imports: [] }
  expect(routeChunkReport(built).errors).toEqual(['no bowl chunk in the build'])
})

test('chunks importing each other in a circle are an error', () => {
  const report = routeChunkReport(manifest({ '_bowl.js': { imports: ['_badge.js'] }, '_badge.js': { imports: ['_bowl.js'] } }))
  expect(report.errors).toEqual(['chunks import each other: _bowl.js -> _badge.js -> _bowl.js'])
})

test('every pre-rendered page and the record are light routes, and every listed route is a real one', () => {
  for (const page of PUBLIC_PAGES) expect(LIGHT_ROUTES).toContain(page.path)
  expect(LIGHT_ROUTES).toContain('/v/:eventId')
  for (const path of Object.keys(ROUTE_MODULES)) {
    const url = path.replaceAll(':eventId', 'e1')
    expect(matchRoutes(routes, url)?.at(-1)?.route.path, path).not.toBe('*')
  }
})
