// Writes the pre-rendered public pages, sitemap.xml and llms.txt into dist (#88), then checks which
// chunks each route downloads (#126). Run by `pnpm build` after the client build and the SSR build
// of src/prerender.tsx; see that file and src/routeChunks.ts.
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const DIST = new URL('../dist/', import.meta.url)
const SSR = new URL('../dist-ssr/', import.meta.url)
const MANIFEST = new URL('.vite/', DIST)

const { prerender, routeChunkReport } = await import(new URL('prerender.js', SSR).href)
const shell = readFileSync(new URL('index.html', DIST), 'utf8')
const manifest = JSON.parse(readFileSync(new URL('manifest.json', MANIFEST), 'utf8'))
const files = prerender(shell, manifest)
for (const [name, text] of Object.entries(files)) writeFileSync(new URL(name, DIST), text)
console.log(`pre-rendered ${Object.keys(files).join(', ')}`)

// What each route downloads: the entry's code and its own, in bytes and gzipped.
const { routes, errors } = routeChunkReport(manifest)
const kB = (bytes) => `${(bytes / 1000).toFixed(1)} kB`.padStart(9)
const weigh = (files) =>
  files.reduce(
    (sum, file) => {
      const bytes = readFileSync(new URL(file.slice(1), DIST))
      return { raw: sum.raw + bytes.length, gzip: sum.gzip + gzipSync(bytes).length }
    },
    { raw: 0, gzip: 0 },
  )
console.log('\nper route (entry included)       JS raw   JS gzip   CSS raw  CSS gzip')
for (const { path, files } of routes) {
  const js = weigh(files.filter((file) => file.endsWith('.js')))
  const css = weigh(files.filter((file) => file.endsWith('.css')))
  console.log(`${path.padEnd(30)} ${kB(js.raw)} ${kB(js.gzip)} ${kB(css.raw)} ${kB(css.gzip)}`)
}

// The SSR bundle and the manifest are only for this step: nothing of them is deployed.
rmSync(SSR, { recursive: true, force: true })
rmSync(MANIFEST, { recursive: true, force: true })
if (errors.length) throw new Error(`a route downloads code it shouldn't:\n${errors.join('\n')}`)
