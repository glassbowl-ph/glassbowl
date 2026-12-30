import { Skeleton } from '../components/PageStatus'
import { AuthCard, AuthFrame } from './AuthFrame'

/** Sign-in's card in its shape, as placeholders, in sign-in's frame: nothing jumps when sign-in
 * loads. As a catalogue sample (/design), the card alone. */
export function SignInLoading({ sample = false }: { sample?: boolean }) {
  if (sample) return <AuthCard busy>{SIGN_IN_PLACEHOLDERS}</AuthCard>
  return <AuthFrame busy>{SIGN_IN_PLACEHOLDERS}</AuthFrame>
}

const SIGN_IN_PLACEHOLDERS = (
  <>
    <p className="visually-hidden">Taking you to sign in…</p>
    <div className="auth__heading">
      <Skeleton width={160} height={44} />
      <Skeleton width="90%" height={20} />
    </div>
    <Skeleton width="100%" height={72} />
    <Skeleton width="100%" height={48} />
  </>
)
