import type { ReactNode } from 'react'

import { Lockup } from '../components/Logo'
import { PoolMotif } from '../components/PoolMotif'
import { ThemeToggle } from '../theme/ThemeToggle'
import './AuthLayout.css'

/** Sign-in screens (Penpot "2 · Sign in & events"): the form on the left, the brand panel with
 * the pool motif on the right. The panel is dropped on narrow screens. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <main id="main" className="auth__form-side">
        <div className="auth__top">
          <Lockup small />
          <ThemeToggle />
        </div>
        <div className="auth__content">{children}</div>
      </main>
      <aside className="auth__brand theme-dark" aria-label="About Glassbowl">
        <p className="auth__headline">
          The raffle draw that proves itself.
        </p>
        <p className="auth__sub">
          Every batch is locked in before the random number that picks its winners even exists.
        </p>
        <PoolMotif className="auth__motif" />
      </aside>
    </div>
  )
}
