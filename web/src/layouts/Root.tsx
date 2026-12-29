import type { ReactNode } from 'react'
import { Outlet } from 'react-router'

import { AuthProvider } from '../auth/AuthProvider'
import { SkipLink } from '../components/SkipLink'
import { WakeGate } from '../wake/WakeGate'

/** Every page: the skip link first, then the page, whose ``<main id="main">`` it jumps to. The
 * pre-render passes the page as ``children`` (it renders pages without the route tree), so the
 * markup it writes matches what hydrates. */
export function Root({ children }: { children?: ReactNode }) {
  return (
    <>
      <SkipLink />
      {children ?? <Outlet />}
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
