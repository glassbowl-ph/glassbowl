import { Outlet } from 'react-router'

import { AuthProvider } from '../auth/AuthProvider'
import { WakeGate } from '../wake/WakeGate'

/** The pages that call the API: they wait for the server to wake. */
export function Root() {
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
