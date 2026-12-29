import type { ReactNode } from 'react'

import { Bowl } from '../components/bowl/Bowl'
import { PublicPage } from '../components/public/PublicPage'
import './AuthLayout.css'

/** How many balls rest in the sign-in page's bowl, and the pile they settle into (signin.html). */
const RESTING_BALLS = 70
const RESTING_SEED = 5

/** Sign-in screens (signin.html): the public header and footer, the form on a card, and a still
 * bowl beside it. The header leaves out its own Sign in and Start free; the bowl is dropped on
 * narrow screens, where it would push the form down. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <PublicPage wayIn={false} className="public-inner auth">
      <div className="auth__card">{children}</div>
      <div className="auth__stage">
        <Bowl entries={RESTING_BALLS} phase="idle" seed={RESTING_SEED} className="auth__bowl" />
      </div>
    </PublicPage>
  )
}
