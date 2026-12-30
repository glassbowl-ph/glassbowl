import { createMemoryRouter, type RouteObject } from 'react-router'

import { loadMatchedRoutes } from '../lazyRoutes'
import { routes } from '../routes'

/** The app's router at ``path``, built as ``main.tsx`` builds it: the lazy routes ``path``
 * matches are loaded first, so the router starts initialised (#126). */
export async function routerAt(path: string) {
  return createMemoryRouter(await loadMatchedRoutes(routes, path), { initialEntries: [path] })
}

/** Like ``routerAt``, but the page at ``slowPath`` waits to download until ``finish()``, so a
 * test can look at the screen while a navigation to it is pending (#133). ``slowPath`` is a route's
 * own absolute ``path`` as ``routes.tsx`` writes it (``'/events'``), not the starting page's:
 * that one is loaded before the router starts, so it would wait on the gate for ever. */
export async function slowRouterAt(path: string, slowPath: string) {
  const gate = Promise.withResolvers<void>()
  const slow = (tree: RouteObject[]): RouteObject[] =>
    tree.map((route) => {
      const children = route.children && slow(route.children)
      const { lazy } = route
      if (route.path !== slowPath || typeof lazy !== 'function') return { ...route, children } as RouteObject
      return {
        ...route,
        children,
        lazy: async () => {
          await gate.promise
          return lazy()
        },
      } as RouteObject
    })
  const router = createMemoryRouter(await loadMatchedRoutes(slow(routes), path), { initialEntries: [path] })
  return { router, finish: () => gate.resolve() }
}
