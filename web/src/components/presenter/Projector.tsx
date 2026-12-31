import type { CSSProperties, Ref } from 'react'

import { WinnerBall } from '../bowl/WinnerBall'
import { nameOf, type Winner } from '../ui/winner'
import { type WinnerLayout, winnerLayout } from './layout'
import './projector.css'

/** The large-display pieces of the presenter window (#21). They size with the viewport (see
 * ``.projector`` in components.css). On a dark projector a winner's name is gold on the stage; on
 * a light one it sits in ink on a gold tile, as gold text on white is unreadable. */

/** A winner on the projector; ``redraw`` marks one that replaced a redrawn entry. */
export type ProjectorWinnerData = Winner & { redraw?: boolean }

/** One winner: its gold ball, then the name (on a gold tile on a light projector), with the
 * public ID below it in mono, outside the tile. Without a name (signed out, or no label column)
 * the ID stands in its place. A redraw's replacement gets a small neutral Redraw tag on the ID's
 * line (not gold, so it never competes with the winner). ``order`` staggers the reveal.
 * Until the bowl's lift has ``landed`` here, the tile keeps its place but is hidden, from screen
 * readers too; ``ballRef`` is where the lift lands. */
export function ProjectorWinner({
  winner,
  size = 'one',
  order = 0,
  landed = true,
  ballRef,
}: {
  winner: ProjectorWinnerData
  size?: WinnerLayout
  order?: number
  landed?: boolean
  ballRef?: Ref<HTMLSpanElement>
}) {
  const name = nameOf(winner)
  const classes = `projector-tile projector-tile--${size}${landed ? '' : ' projector-tile--waiting'}`
  return (
    <div className={classes} style={{ '--order': order } as CSSProperties}>
      <WinnerBall landed={landed} ref={ballRef} className="projector-tile__ball" />
      <div className="projector-tile__card">
        <p className="projector-tile__name">{name ?? winner.id}</p>
      </div>
      {(name || winner.redraw) && (
        <p className="projector-tile__id">
          {name && winner.id}
          {/* A space, so the ID and the tag are read as two words, not "GB-0242Redraw". */}
          {name && winner.redraw && ' '}
          {winner.redraw && <span className="projector-tile__tag">Redraw</span>}
        </p>
      )}
    </div>
  )
}

export const WINNERS_PER_SCREEN = 10

const ALL_LANDED = () => true

/** One screen of a reveal, in committed order: one alone (``size`` one), up to three large in a
 * row, more in the 5 × 2 grid (at most 10). Tile ``i`` shows once ``landed(i)``; ``ballRef(i)`` is
 * where winner ``i``'s lift lands. */
export function ProjectorWinnerGrid({
  winners,
  size = winnerLayout(winners.length),
  landed = ALL_LANDED,
  ballRef,
}: {
  winners: readonly ProjectorWinnerData[]
  size?: WinnerLayout
  landed?: (index: number) => boolean
  ballRef?: (index: number) => Ref<HTMLSpanElement>
}) {
  if (winners.length > WINNERS_PER_SCREEN) {
    throw new Error(`a screen shows at most ${WINNERS_PER_SCREEN} winners`)
  }
  return (
    <ol className={`projector-tiles projector-tiles--${size}`}>
      {winners.map((winner, i) => (
        <li key={winner.id}>
          <ProjectorWinner winner={winner} size={size} order={i} landed={landed(i)} ballRef={ballRef?.(i)} />
        </li>
      ))}
    </ol>
  )
}
