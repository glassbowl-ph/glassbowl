import type { ReactNode } from 'react'

import type { RoundState } from '../api'
import { Bowl } from '../components/bowl/Bowl'
import type { BatchBowl } from '../components/bowl/useBatchBowl'
import { BowlCount } from '../components/draw/BowlCount'

import { bowlCountOf } from './progress'
import { STATUS_HEADING_ID } from './statusFocus'

/** The draw card: the bowl and who's in it, beside the batch, whose status heading is
 * ``STATUS_HEADING_ID`` (it takes focus through ``useStatusFocus``). */
export function DrawCard({
  draw,
  round,
  entries,
  children,
}: {
  draw: BatchBowl
  round: RoundState
  /** The size of the locked-in list. */
  entries: number
  children: ReactNode
}) {
  return (
    <section className="draw-card" aria-labelledby={STATUS_HEADING_ID}>
      <div className="draw-card__bowl">
        <Bowl {...draw.bowl} />
        <BowlCount count={bowlCountOf(round, entries)} />
      </div>
      <div className="draw-card__body">{children}</div>
    </section>
  )
}
