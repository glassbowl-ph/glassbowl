import { type ReactNode, type RefObject, useEffect, useRef } from 'react'

import { Bowl } from '../components/bowl/Bowl'
import type { BatchBowlProps } from '../components/bowl/useBatchBowl'
import { BowlCount } from '../components/draw/BowlCount'
import type { BowlCountData } from '../components/draw/words'
import { useMediaQuery } from '../lib/useMediaQuery'
import { useReducedMotion } from '../lib/useReducedMotion'

/** The id of the draw card's status heading, which takes focus as the batch moves on. */
export const STATUS_HEADING_ID = 'draw-status'

/** Where the card's main button moves to a bar along the foot of the screen (console.css). */
const FOOT_BAR = '(max-width: 860px)'

/** The draw card: the bowl and who's in it, beside the batch (``children``), whose status heading
 * is ``STATUS_HEADING_ID``. Mounted once for the round, so its bowl lives through the first lock-in. */
export function DrawCard({
  bowl,
  count,
  focusKey,
  lockedIn,
  children,
}: {
  bowl: BatchBowlProps
  count: BowlCountData
  /** Where the batch stands (a lock-in, the countdown, a reveal): when it changes, the status
   * heading takes focus (``useStatusFocus``). */
  focusKey: string
  /** The batch locked in and waiting for its number (its commitment), or ``null``: as it changes to
   * a new one, a narrow screen scrolls the card into view. */
  lockedIn: string | null
  children: ReactNode
}) {
  const card = useRef<HTMLElement>(null)
  useStatusFocus(focusKey)
  useIntoViewOnLockIn(lockedIn, card)
  return (
    <section ref={card} className="draw-card" aria-labelledby={STATUS_HEADING_ID}>
      <div className="draw-card__bowl">
        <Bowl {...bowl} />
        <BowlCount count={count} />
      </div>
      <div className="draw-card__body">{children}</div>
    </section>
  )
}

/** On a narrow screen the card's button is in a bar at the foot of the screen, and the card can sit
 * below it, so when a batch locks in the card scrolls to the top: the countdown, then the rows the
 * winners fly into, stay in view above the bar. */
function useIntoViewOnLockIn(lockedIn: string | null, card: RefObject<HTMLElement | null>): void {
  const narrow = useMediaQuery(FOOT_BAR)
  const reducedMotion = useReducedMotion()
  const last = useRef(lockedIn)
  useEffect(() => {
    if (last.current === lockedIn) return
    last.current = lockedIn
    if (lockedIn === null || !narrow) return
    card.current?.scrollIntoView?.({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' })
  }, [lockedIn, narrow, reducedMotion, card])
}

/** When ``key`` changes, the card's status heading takes focus if focus was in the card or lost with
 * the part re-rendered, so keyboard and screen-reader users keep their place. Opening the page
 * moves nothing. */
function useStatusFocus(key: string): void {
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
