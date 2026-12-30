import { Outlet } from 'react-router'

import { useAuth } from '../auth/context'
import { PageLoading } from '../components/PageStatus'
import { useRedirect } from '../lib/useRedirect'

export function RequireAccount() {
  const { account } = useAuth()
  useRedirect(account === null ? '/sign-in' : null)
  if (account === undefined) return null // still checking
  // Signed out: a line, not the empty page <Navigate> would leave while sign-in loads (#133).
  // Not the last page either, which would ask the API for what a signed-out visitor can't see.
  return account ? <Outlet /> : <PageLoading>Taking you to sign in…</PageLoading>
}
