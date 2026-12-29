import type { ReactNode } from 'react'

import { Bowl } from '../components/bowl/Bowl'
import type { BatchBowl } from '../components/bowl/useBatchBowl'
import { BowlCount } from '../components/draw/BowlCount'
import type { BowlCountData } from '../components/draw/words'

import { STATUS_HEADING_ID } from './statusFocus'

/** The draw card: the bowl and who's in it, beside the batch, whose status heading is
 * ``STATUS_HEADING_ID`` (it takes focus through ``useStatusFocus``). */
export function DrawCard({ draw, count, children }: { draw: BatchBowl; count: BowlCountData; children: ReactNode }) {
  return (
    <section className="draw-card" aria-labelledby={STATUS_HEADING_ID}>
      <div className="draw-card__bowl">
        <Bowl {...draw.bowl} />
        <BowlCount count={count} />
      </div>
      <div className="draw-card__body">{children}</div>
    </section>
  )
}
