import { Outlet } from 'react-router'

import { useAuth } from '../auth/context'
import { useSignedInHint } from '../auth/signedInHint'
import { useRedirect } from '../lib/useRedirect'
import { SignInLoading } from './SignInLoading'

export function RequireAccount() {
  const { account } = useAuth()
  useRedirect(account === null ? '/sign-in' : null)
  // Still checking: a browser that was signed in here last (the hint) waits on a blank page, so a
  // signed-in organiser never sees sign-in flash by; anyone else gets sign-in's frame at once.
  const signedInHere = useSignedInHint()
  if (account === undefined) return signedInHere ? null : <SignInLoading />
  // Signed out: sign-in's own frame, not the empty page <Navigate> would leave while sign-in loads
  // (#133). Not the last page either, which would ask the API for what a signed-out visitor can't see.
  return account ? <Outlet /> : <SignInLoading />
}
