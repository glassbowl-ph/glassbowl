import { Skeleton } from '../components/PageStatus'
import { AuthCard, AuthFrame } from './AuthFrame'

/** Sign-in's card in its shape, as placeholders, in sign-in's frame: nothing jumps when sign-in
 * loads. As a catalogue sample (/design), the card alone. */
export function SignInLoading({ sample = false }: { sample?: boolean }) {
  if (sample) return <AuthCard busy>{SIGN_IN_PLACEHOLDERS}</AuthCard>
  // The bowl's column as an empty box of its size (AuthLayout.css hides it where the bowl isn't
  // shown): the bowl itself stays out of the entry chunk.
  return (
    <AuthFrame busy stage={<div className="auth__stage" aria-hidden="true" />}>
      {SIGN_IN_PLACEHOLDERS}
    </AuthFrame>
  )
}

/** Sign-in's request screen, block for block: the heading and its two-line lead, the email field
 * and its button (``auth__form``), and the "New here?" note. */
const SIGN_IN_PLACEHOLDERS = (
  <>
    <p className="visually-hidden">Taking you to sign in…</p>
    <div className="auth__heading">
      <Skeleton width={160} height={44} />
      <Skeleton width="100%" height={22} />
      <Skeleton width="70%" height={22} />
    </div>
    <div className="auth__form">
      <Skeleton width="100%" height={72} />
      <Skeleton width="100%" height={48} />
    </div>
    <div className="auth__heading">
      <Skeleton width="100%" height={16} />
      <Skeleton width="60%" height={16} />
    </div>
  </>
)
