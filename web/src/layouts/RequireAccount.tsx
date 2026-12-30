import { Outlet } from 'react-router'

import { useAuth } from '../auth/context'
import { useRedirect } from '../lib/useRedirect'
import { SignInLoading } from './SignInLoading'

export function RequireAccount() {
  const { account } = useAuth()
  useRedirect(account === null ? '/sign-in' : null)
  if (account === undefined) return null // still checking
  // Signed out: sign-in's own frame, not the empty page <Navigate> would leave while sign-in loads
  // (#133). Not the last page either, which would ask the API for what a signed-out visitor can't see.
  return account ? <Outlet /> : <SignInLoading />
}
