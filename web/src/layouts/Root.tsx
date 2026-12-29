import type { ReactNode } from 'react'
import { Outlet, ScrollRestoration } from 'react-router'

import { AuthProvider } from '../auth/AuthProvider'
import { SkipLink } from '../components/SkipLink'
import { WakeGate } from '../wake/WakeGate'

/** Every page: the skip link first, then the page, whose ``<main id="main">`` it jumps to. The
 * pre-render passes the page as ``children`` (it renders pages without the route tree), so the
 * markup it writes matches what hydrates.
 *
 * In the router, ``ScrollRestoration`` opens each new page at its top (or at the element its
 * ``#hash`` names) and puts Back and Forward where the page was left. It needs the data router, so
 * the pre-render, which has none, leaves it out; it renders nothing and touches ``window`` only in
 * effects, so the markup is the same either way. */
export function Root({ children }: { children?: ReactNode }) {
  return (
    <>
      <SkipLink />
      {children ?? (
        <>
          <ScrollRestoration />
          <Outlet />
        </>
      )}
    </>
  )
}

/** The pages that call the API: they wait for the server to wake. */
export function WithServer() {
  return (
    <WakeGate>
      <Outlet />
    </WakeGate>
  )
}

/** The pages that need to know who's signed in: they ask the server (``/me``) once, on load. The
 * public audit page sits outside, so an audience's phones never ask. */
export function WithAccount() {
  return (
    <AuthProvider>
      <Outlet />
    </AuthProvider>
  )
}
