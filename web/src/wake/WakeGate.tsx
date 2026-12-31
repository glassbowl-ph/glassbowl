import { lazy, type ReactNode, Suspense, useEffect, useState } from 'react'

import { PageMain } from '../components/PageMain'
import { useServerAwake } from './useServerAwake'
import './WakeGate.css'

/** How long the server has to wake before the screen says it's still waking. */
const SLOW_WAKE_MS = 10_000

// Lazy: the gate is in the entry chunk, which must never download the bowl (routeChunks.ts).
const StillBowl = lazy(async () => ({ default: (await import('../components/public/StillBowl')).StillBowl }))

/** Holds the app until the API answers (it sleeps when idle, and the first visit wakes it). It asks
 * nothing more than ``useServerAwake`` does: the second line is only a timer. */
export function WakeGate({ children }: { children: ReactNode }) {
  const awake = useServerAwake()
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (awake) return
    const timer = setTimeout(() => setSlow(true), SLOW_WAKE_MS)
    return () => clearTimeout(timer)
  }, [awake])
  if (awake) return children
  return (
    <PageMain className="centered">
      <WakingUp slow={slow} />
    </PageMain>
  )
}

/** The holding screen's content: the still bowl, what's happening, and once it has taken a while
 * (``slow``), that it still is. The bowl's box keeps its size before the bowl arrives. The busy
 * part leaves out the status line: assistive tech may hold back updates inside a busy element, and
 * the 10-second line must be announced. */
export function WakingUp({ slow }: { slow: boolean }) {
  return (
    <div className="waking-up">
      <div className="waking-up__now" aria-busy="true">
        <div className="waking-up__figure">
          <Suspense fallback={null}>
            <StillBowl />
          </Suspense>
        </div>
        <p className="lead">Waking up Glassbowl. The first visit after a quiet spell can take up to a minute.</p>
      </div>
      <p className="muted" role="status">
        {slow && 'Still waking up: Glassbowl’s server sleeps when it’s quiet, and this page opens as soon as it answers.'}
      </p>
    </div>
  )
}
