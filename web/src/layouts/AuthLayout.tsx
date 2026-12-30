import type { ReactNode } from 'react'

import { Bowl } from '../components/bowl/Bowl'
import { PublicPage } from '../components/public/PublicPage'
import { useMediaQuery } from '../lib/useMediaQuery'
import './AuthLayout.css'

/** How many balls rest in the sign-in page's bowl, and the pile they settle into (signin.html). */
const RESTING_BALLS = 70
const RESTING_SEED = 5
/** Wide enough for the bowl beside the card (AuthLayout.css stacks them below it). */
const WIDE = '(width >= 960px)'

/** Sign-in screens (signin.html): the public header and footer, the form on a card, and a still
 * bowl beside it. The header leaves out its own Sign in and Start free; the bowl isn't rendered on
 * narrow screens, where it would push the form down. */
export function AuthLayout({ children }: { children: ReactNode }) {
  // Only where it shows: no bowl (and no pre-settling its pile) on narrow screens, nor on the server.
  const wide = useMediaQuery(WIDE)
  return (
    <PublicPage wayIn={false} className="public-inner auth">
      <div className="auth__card">{children}</div>
      {wide && (
        <div className="auth__stage">
          <Bowl entries={RESTING_BALLS} phase="idle" seed={RESTING_SEED} className="auth__bowl" />
        </div>
      )}
    </PublicPage>
  )
}
