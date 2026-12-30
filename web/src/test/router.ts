import { createMemoryRouter } from 'react-router'

import { loadMatchedRoutes } from '../lazyRoutes'
import { routes } from '../routes'

/** The app's router at ``path``, built as ``main.tsx`` builds it: the lazy routes ``path``
 * matches are loaded first, so the router starts initialised (#126). */
export async function routerAt(path: string) {
  return createMemoryRouter(await loadMatchedRoutes(routes, path), { initialEntries: [path] })
}
