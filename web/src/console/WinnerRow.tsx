import { Fragment, type Ref } from 'react'

import type { Winner } from '../api'
import { WinnerBall } from '../components/bowl/WinnerBall'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'

/** One place in a drawn batch: the slot its gold ball lands in, the name the room hears first, the
 * ID in mono (after any entries redrawn from this place, struck through), and Redraw. Until its ball
 * lands, only the empty slot shows. */
export function WinnerRow({
  winner,
  replaced = [],
  landed,
  ballRef,
  onRedraw,
}: {
  winner: Winner
  /** The entries redrawn from this place before ``winner``, first one first. */
  replaced?: readonly string[]
  landed: boolean
  /** The slot, for the bowl's lift to find. */
  ballRef?: Ref<HTMLSpanElement>
  /** Offered while the batch can still take a redraw. */
  onRedraw?: () => void
}) {
  const named = winner.label !== '' && winner.label !== winner.id
  return (
    <li className={landed ? 'winner-row winner-row--landed' : 'winner-row winner-row--waiting'}>
      <WinnerBall landed={landed} ref={ballRef} className="winner-row__ball" />
      <span className="winner-row__name">{named ? winner.label : winner.id}</span>
      <span className="winner-row__id">
        {replaced.map((earlier) => (
          <Fragment key={earlier}>
            <s>{earlier}</s>
            <span className="visually-hidden"> redrawn, replaced by </span>
            <span aria-hidden="true">→</span>
          </Fragment>
        ))}
        {(named || replaced.length > 0) && <span>{winner.id}</span>}
        {replaced.length > 0 && <Badge kind="redraw" size="small" />}
      </span>
      {onRedraw && (
        <Button
          variant="ghost"
          size="small"
          className="winner-row__action"
          aria-label={named ? `Redraw ${winner.label}, ${winner.id}` : `Redraw ${winner.id}`}
          onClick={onRedraw}
        >
          Redraw…
        </Button>
      )}
    </li>
  )
}
