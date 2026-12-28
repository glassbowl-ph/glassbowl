import type { BatchStatus } from '../../api'
import type { BowlPhase } from './engine'

/**
 * What the bowl does for a batch: it shakes while locked in and waiting for the public random
 * number, stops shaking once the number exists (`revealAt`, ms since the epoch, as `now`), and
 * lifts the winners once they are revealed. No batch, or a voided one, leaves it still.
 */
export function bowlPhaseOf({ status, revealAt, now }: { status: BatchStatus | null; revealAt: number; now: number }): BowlPhase {
  if (status === 'COMMITTED') return now < revealAt ? 'waiting' : 'settling'
  if (status === 'REVEALED') return 'revealing'
  return 'idle'
}
