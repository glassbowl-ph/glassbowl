import type { BatchStatus } from '../../api'
import type { BowlPhase } from './engine'

/**
 * What the bowl does for a batch: it shakes while locked in and waiting for the public random
 * number, stops shaking once the number is `due`, and lifts the winners once they are revealed:
 * `live`, with their flights, or else (a batch drawn before this screen saw it) placed at once. No
 * batch, or a voided one, leaves it still.
 */
export function bowlPhaseOf({ status, due, live }: { status: BatchStatus | null; due: boolean; live: boolean }): BowlPhase {
  if (status === 'COMMITTED') return due ? 'settling' : 'waiting'
  if (status === 'REVEALED') return live ? 'revealing' : 'done'
  return 'idle'
}
