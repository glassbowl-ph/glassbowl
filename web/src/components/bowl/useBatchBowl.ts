import { type RefCallback, useState } from 'react'

import type { BatchStatus } from '../../api'
import type { BowlProps } from './Bowl'
import { bowlPhaseOf } from './phase'
import { useBowlReveal } from './useBowlReveal'

/** What a batch decides about its bowl: spread these into `<Bowl>`. */
export type BatchBowlProps = Pick<BowlProps, 'entries' | 'phase' | 'drawKey' | 'winners' | 'targetOf' | 'onLanded'>

export type BatchBowlInput = {
  /** The pool: the batch's commitment, or the next batch's between draws. A new key refills the bowl
   * and forgets what it lifted. */
  drawKey: string
  /** The batch's status; ``null`` without one (between draws). */
  status: BatchStatus | null
  /** Whether its public random number is due (``useDue``): the bowl stops shaking. */
  due: boolean
  /** How many entries it draws from. */
  pool: number
  /** Its winners' entry IDs as they stand (a redraw's replacement in its place), in committed
   * order; none before it's revealed. */
  winners: readonly string[]
  /** Play the lifts of a batch revealed before this screen saw it (the projector replays each
   * batch). Otherwise such a batch is shown as it stands, every winner in place, until a redraw. */
  replay: boolean
}

export type BatchBowl = {
  bowl: BatchBowlProps
  /** How many of the winners are in their places. */
  landed: number
  /** Whether winner ``index``, as it stands, is in its place: its ball has landed, or the batch
   * is shown as it stands. */
  hasLanded: (index: number) => boolean
  /** Winner ``index``'s ball (its WinnerBall), for the lift to find. */
  refFor: (index: number) => RefCallback<Element>
}

/**
 * The bowl for a batch, on the console and the projector alike: it shakes while the batch waits for
 * its public random number, settles once the number is due, then lifts each winner into its place in
 * committed order, and a redraw's replacement into the place it takes. A batch revealed before this
 * screen saw it locked in isn't replayed (unless ``replay``): every winner is in place from the first
 * frame.
 */
export function useBatchBowl({ drawKey, status, due, pool, winners, replay }: BatchBowlInput): BatchBowl {
  const live = useSawItDrawn(drawKey, status, winners) || replay
  const reveal = useBowlReveal(drawKey)
  const hasLanded = (index: number) => !live || reveal.landedIds.has(winners[index])
  return {
    bowl: {
      entries: pool,
      phase: bowlPhaseOf({ status, due, live }),
      drawKey,
      winners,
      targetOf: reveal.targetOf,
      onLanded: reveal.onLanded,
    },
    landed: live ? winners.filter((id) => reveal.landedIds.has(id)).length : winners.length,
    hasLanded,
    refFor: reveal.refFor,
  }
}

/** Whether this screen saw the batch before it was revealed, or saw its winners change since (a
 * redraw): then its lifts play. */
function useSawItDrawn(drawKey: string, status: BatchStatus | null, winners: readonly string[]): boolean {
  const ids = winners.join(' ')
  const [first, setFirst] = useState<{ drawKey: string; before: boolean; ids: string } | null>(null)
  if (first?.drawKey !== drawKey) {
    const seen = { drawKey, before: status !== 'REVEALED', ids }
    setFirst(seen)
    return seen.before
  }
  return first.before || ids !== first.ids
}
