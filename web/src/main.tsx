import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './styles/tokens.css'
import './styles/base.css'
import './styles/components.css'

import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router'

import { loadMatchedRoutes } from './lazyRoutes'
import { routes } from './routes'
import { syncTitle } from './seo/title'

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root')

// After a deploy, an open tab still asks for the old build's chunks, which are gone: Pages answers
// with the app's shell (status 200, as there's no 404.html), so the import fails. Reload to fetch
// the new build, but at most once a minute, so a chunk that's really missing can't loop (#126).
const RELOADED_AT = 'glassbowl:chunk-reload'
window.addEventListener('vite:preloadError', (event) => {
  const last = Number(sessionStorage.getItem(RELOADED_AT) ?? 0)
  if (Date.now() - last < 60_000) return
  sessionStorage.setItem(RELOADED_AT, String(Date.now()))
  event.preventDefault()
  window.location.reload()
})

// Load the page this address opens before the router exists, so it starts initialised and
// hydrates a pre-rendered page at once, with no fallback in between (#126). If its code doesn't
// download, start without it: the router tries again and, failing, shows its error page in place
// of the pre-rendered markup, which would otherwise stay on screen, never working.
let loadedFirst = true
const router = createBrowserRouter(
  await loadMatchedRoutes(routes, window.location.pathname).catch(() => {
    loadedFirst = false
    return routes
  }),
)
syncTitle(router)
const app = (
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>
)
// A public page comes pre-rendered (#88): hydrate it, keeping its markup. Every other route
// gets the empty shell.
if (root.hasChildNodes() && loadedFirst) hydrateRoot(root, app)
else {
  root.replaceChildren()
  createRoot(root).render(app)
}
