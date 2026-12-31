import type { ReactNode } from 'react'

import { PublicPage } from '../components/public/PublicPage'
import './AuthLayout.css'

/** The sign-in screens' frame without the bowl (signin.html): the public header and footer, the
 * card, and whatever stands beside it. Apart from ``AuthLayout`` so the entry chunk, which must
 * never download the bowl, can show the frame while sign-in loads (``RequireAccount``). */
export function AuthFrame({ stage, busy = false, children }: { stage?: ReactNode; busy?: boolean; children: ReactNode }) {
  return (
    <PublicPage wayIn={false} className="public-inner auth">
      <AuthCard busy={busy}>{children}</AuthCard>
      {stage}
    </PublicPage>
  )
}

/** The sign-in card alone: in the frame, or as a catalogue sample (/design). */
export function AuthCard({ busy = false, children }: { busy?: boolean; children: ReactNode }) {
  return (
    <div className="auth__card" aria-busy={busy || undefined}>
      {children}
    </div>
  )
}
