import { matchRoutes, type RouteObject } from 'react-router'

/**
 * A copy of ``routes`` with the ``lazy`` routes that match ``location`` already loaded (#126).
 *
 * Why: a router whose first matches include a ``lazy`` route starts uninitialised and renders its
 * ``HydrateFallback`` (``null`` and a warning when there's none) until the code arrives, which
 * would throw away a pre-rendered page's markup on hydration. Loading those routes first, before
 * the router exists, lets it start initialised and render the page at once. Routes that don't
 * match stay ``lazy`` and load on navigation. ``routes`` itself is never changed.
 */
export async function loadMatchedRoutes(routes: RouteObject[], location: string): Promise<RouteObject[]> {
  const matched = new Set((matchRoutes(routes, location) ?? []).map((match) => match.route))
  const load = async (route: RouteObject): Promise<RouteObject> => {
    const children = route.children && (await Promise.all(route.children.map(load)))
    if (!matched.has(route) || !route.lazy) return children ? { ...route, children } : { ...route }
    if (typeof route.lazy !== 'function') throw new Error('loadMatchedRoutes takes only the function form of lazy')
    const { lazy, ...rest } = route
    return { ...rest, ...(await lazy()), ...(children ? { children } : {}) } as RouteObject
  }
  return Promise.all(routes.map(load))
}
