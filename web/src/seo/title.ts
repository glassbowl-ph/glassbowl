import { useEffect } from 'react'
import { type createBrowserRouter, useLocation } from 'react-router'

import { publicPage, SITE_NAME } from './site'

type Router = ReturnType<typeof createBrowserRouter>

const TITLE_SEPARATOR = ' · '

/** "Console · Spring Fair · Glassbowl": the parts that are known, then the app's name. */
export const pageTitle = (...parts: ReadonlyArray<string | null | undefined>): string =>
  [...parts.filter((part): part is string => Boolean(part)), SITE_NAME].join(TITLE_SEPARATOR)

/** Keeps the tab's title in step as the app moves between pages without reloading: a public
 * page's own title, otherwise the app's name, which an app page then replaces with its own
 * (``usePageTitle``). It acts only when the path changes, so a router update on the same page
 * (a form submitting, a search param) leaves the page's title alone. Crawlers read the
 * pre-rendered title instead. */
export function syncTitle(router: Router): void {
  let shownPath: string | null = null
  const update = (path: string) => {
    if (path === shownPath) return
    shownPath = path
    document.title = publicPage(path === '/home' ? '/' : path)?.title ?? SITE_NAME
  }
  update(router.state.location.pathname)
  router.subscribe((state) => update(state.location.pathname))
}

/** Titles an app page's tab, "Console · Spring Fair · Glassbowl", leaving out parts not known yet.
 * ``syncTitle`` subscribes before the router renders, so its reset on a new path always comes
 * first; the path is a dependency so the title is set again after that reset. Call it once, in the
 * page itself, never in a layout too: a parent's effects run after its child's, so the layout's
 * title would win. */
export function usePageTitle(...parts: ReadonlyArray<string | null | undefined>): void {
  const { pathname } = useLocation()
  const title = pageTitle(...parts)
  useEffect(() => {
    document.title = title
  }, [title, pathname])
}
