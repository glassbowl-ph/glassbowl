import { type RefCallback, useEffect, useRef, useState } from 'react'

import type { Batch, RoundState } from '../api'
import type { BowlProps } from '../components/bowl/Bowl'
import { bowlPhaseOf } from '../components/bowl/phase'
import { useBowlReveal } from '../components/bowl/useBowlReveal'

import { replacedBefore } from './progress'

/** The id of the draw card's status heading, which takes focus as the batch moves on. */
export const STATUS_HEADING_ID = 'draw-status'

/** The console's bowl for the round's newest batch, and where its winners land. */
export type DrawBowl = {
  bowl: BowlProps
  /** Whether winner ``index``'s ball has landed in its row. */
  landed: (index: number) => boolean
  /** Winner ``index``'s slot, for the lift to find. */
  ballRef: (index: number) => RefCallback<Element>
}

/**
 * The bowl beside the round's newest batch. It shakes while the batch waits for its public random
 * number, settles once the number exists, then lifts the winners into their rows in locked-in order,
 * and a redraw's replacement after them. Only a batch this console saw locked in, or redrawn, is
 * lifted: one already drawn when the console opened is shown as it stands, without replaying it.
 */
export function useDrawBowl(round: RoundState, latest: Batch | undefined, now: number): DrawBowl {
  const drawKey = latest ? latest.commitment_hash : `round-${round.number}`
  const live = useLiveBatch(latest)
  // The pool the batch drew from, held for the whole draw: the round's count drops once its winners
  // are out, and a new count would refill the bowl mid-lift.
  const pool = usePinned(round.eligible, drawKey)
  const reveal = useBowlReveal(drawKey)

  const revealed = latest?.status === 'REVEALED' ? latest : undefined
  const winners = revealed ? revealed.winners : []
  const replacements = revealed ? revealed.replacements.map((r) => r.replaced_by.id) : []
  /** The row a lift lands in: the batch's winners in order, then each replacement in its place. */
  const rowOf = (index: number) => {
    if (index < winners.length || !revealed) return index
    const id = replacements[index - winners.length]
    return winners.findIndex((winner) => winner.id === id || replacedBefore(revealed, winner.id).includes(id))
  }

  const phase = latest
    ? revealed
      ? live
        ? 'revealing'
        : 'done'
      : bowlPhaseOf({ status: latest.status, revealAt: Date.parse(latest.reveal_at), now })
    : 'idle'
  return {
    bowl: {
      entries: latest?.commitment?.poolSize ?? pool,
      phase,
      winners: [...winners.map((winner) => winner.id), ...replacements],
      drawKey,
      targetOf: (index) => reveal.targetOf(rowOf(index)),
      onLanded: reveal.onLanded,
      size: 'panel',
    },
    // A batch shown as it stands has every ball in place from the first frame.
    landed: (index) => phase === 'done' || index < reveal.landed,
    ballRef: reveal.refFor,
  }
}

/** Whether this console saw ``batch`` locked in, or saw a redraw added to it: then its lifts play. */
function useLiveBatch(batch: Batch | undefined): boolean {
  const [first, setFirst] = useState<{ hash: string; committed: boolean; redraws: number } | null>(null)
  if (batch && first?.hash !== batch.commitment_hash) {
    const seen = { hash: batch.commitment_hash, committed: batch.status === 'COMMITTED', redraws: batch.replacements.length }
    setFirst(seen)
    return seen.committed
  }
  if (!batch || !first) return false
  return first.committed || batch.replacements.length > first.redraws
}

/** ``value`` as it was when ``key`` was first seen. */
function usePinned<T>(value: T, key: string): T {
  const [pinned, setPinned] = useState({ key, value })
  if (pinned.key !== key) {
    setPinned({ key, value })
    return value
  }
  return pinned.value
}

/** When ``key`` changes (a lock-in, the countdown, a reveal), the draw card's status heading takes
 * focus if focus was in the card or lost with the part re-rendered, so keyboard and screen-reader
 * users keep their place. Opening the page moves nothing. Call it where the card's remounts don't
 * reset it (the first batch's card gives way to the drawing one). */
export function useStatusFocus(key: string): void {
  const last = useRef(key)
  useEffect(() => {
    if (last.current === key) return
    last.current = key
    const heading = document.getElementById(STATUS_HEADING_ID)
    const active = document.activeElement
    const lost = active === null || active === document.body
    if (heading && (lost || heading.closest('.draw-card')?.contains(active))) heading.focus()
  }, [key])
}
