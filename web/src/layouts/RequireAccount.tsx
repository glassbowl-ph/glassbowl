import { Outlet } from 'react-router'

import { useAuth } from '../auth/context'
import { Skeleton } from '../components/PageStatus'
import { useRedirect } from '../lib/useRedirect'
import { AuthFrame } from './AuthFrame'

export function RequireAccount() {
  const { account } = useAuth()
  useRedirect(account === null ? '/sign-in' : null)
  if (account === undefined) return null // still checking
  // Signed out: sign-in's own frame, not the empty page <Navigate> would leave while sign-in loads
  // (#133). Not the last page either, which would ask the API for what a signed-out visitor can't see.
  return account ? <Outlet /> : <SignInLoading />
}

/** Sign-in's card in its shape, as placeholders, in sign-in's frame: nothing jumps when it loads. */
function SignInLoading() {
  return (
    <AuthFrame busy>
      <p className="visually-hidden">Taking you to sign in…</p>
      <div className="auth__heading">
        <Skeleton width={160} height={44} />
        <Skeleton width="90%" height={20} />
      </div>
      <Skeleton width="100%" height={72} />
      <Skeleton width="100%" height={48} />
    </AuthFrame>
  )
}
