import type { ReactNode } from 'react'

import { Symbol } from '../components/Logo'
import { useServerAwake } from './useServerAwake'

export function WakeGate({ children }: { children: ReactNode }) {
  const awake = useServerAwake()
  if (!awake) {
    return (
      <main id="main" className="centered" aria-busy="true">
        <Symbol size={48} />
        <p className="lead">Waking up the server…</p>
      </main>
    )
  }
  return children
}
