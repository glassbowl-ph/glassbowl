import { type ReactNode, useEffect, useRef } from 'react'

import { Bowl } from '../components/bowl/Bowl'
import type { BatchBowlProps } from '../components/bowl/useBatchBowl'
import { BowlCount } from '../components/draw/BowlCount'
import type { BowlCountData } from '../components/draw/words'

/** The id of the draw card's status heading, which takes focus as the batch moves on. */
export const STATUS_HEADING_ID = 'draw-status'

/** The draw card: the bowl and who's in it, beside the batch (``children``), whose status heading
 * is ``STATUS_HEADING_ID``. Mounted once for the round, so its bowl lives through the first lock-in. */
export function DrawCard({
  bowl,
  count,
  focusKey,
  children,
}: {
  bowl: BatchBowlProps
  count: BowlCountData
  /** Where the batch stands (a lock-in, the countdown, a reveal): when it changes, the status
   * heading takes focus (``useStatusFocus``). */
  focusKey: string
  children: ReactNode
}) {
  useStatusFocus(focusKey)
  return (
    <section className="draw-card" aria-labelledby={STATUS_HEADING_ID}>
      <div className="draw-card__bowl">
        <Bowl {...bowl} />
        <BowlCount count={count} />
      </div>
      <div className="draw-card__body">{children}</div>
    </section>
  )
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
