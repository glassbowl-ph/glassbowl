import { memo, type Ref } from 'react'

import type { Winner } from '../api'
import { WinnerBall } from '../components/bowl/WinnerBall'
import { RedrawChain } from '../components/draw/BatchWinners'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { nameOf } from '../components/ui/winner'

/** One place in a drawn batch: the slot its gold ball lands in, the name the room hears first, the
 * ID in mono (after any entries redrawn from this place, struck through), and Redraw. Until its ball
 * lands, only the empty slot shows. Memoised, so a landing re-renders only its own row. */
export const WinnerRow = memo(function WinnerRow({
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
  /** Redraw this winner (by entry ID); offered while the batch can still take a redraw. */
  onRedraw?: (entryId: string) => void
}) {
  const name = nameOf(winner)
  return (
    <li className={landed ? 'winner-row winner-row--landed' : 'winner-row winner-row--waiting'}>
      <WinnerBall landed={landed} ref={ballRef} className="winner-row__ball" />
      <span className="winner-row__name">{name ?? winner.id}</span>
      <span className="winner-row__id">
        <RedrawChain replaced={replaced} />
        {(name || replaced.length > 0) && <span>{winner.id}</span>}
        {replaced.length > 0 && <Badge kind="redraw" size="small" />}
      </span>
      {onRedraw && (
        <Button
          variant="ghost"
          size="small"
          className="winner-row__action"
          aria-label={name ? `Redraw ${name}, ${winner.id}` : `Redraw ${winner.id}`}
          onClick={() => onRedraw(winner.id)}
        >
          Redraw…
        </Button>
      )}
    </li>
  )
})
