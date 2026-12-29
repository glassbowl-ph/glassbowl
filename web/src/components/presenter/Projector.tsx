import type { CSSProperties, Ref } from 'react'

import { WinnerBall } from '../bowl/WinnerBall'
import { InfoIcon, LockIcon, VerifiedIcon } from '../icons'
import type { Winner } from '../ui/cards'
import './projector.css'

/** The large-display pieces of the presenter window (#21). They size with the viewport (see
 * ``.projector`` in components.css). On a dark projector a winner's name is gold on the stage; on
 * a light one it sits in ink on a gold tile, as gold text on white is unreadable. */

/** How big a winner stands: alone (one at a time), up to three in a row, or the 5 × 2 grid. */
type TileSize = 'one' | 'few' | 'grid'

/** One winner: its gold ball, then the name (on a gold tile on a light projector), with the
 * public ID below it in mono, outside the tile. Without a name (signed out, or no label column)
 * the ID stands in its place. ``order`` staggers the reveal.
 * Until the bowl's lift has ``landed`` here, the tile keeps its place but is hidden, from screen
 * readers too; ``ballRef`` is where the lift lands. */
export function ProjectorWinner({
  winner,
  size = 'one',
  order = 0,
  landed = true,
  ballRef,
}: {
  winner: Winner
  size?: TileSize
  order?: number
  landed?: boolean
  ballRef?: Ref<HTMLSpanElement>
}) {
  const name = winner.label && winner.label !== winner.id ? winner.label : null
  const classes = `projector-tile projector-tile--${size}${landed ? '' : ' projector-tile--waiting'}`
  return (
    <div className={classes} style={{ '--order': order } as CSSProperties}>
      <WinnerBall landed={landed} ref={ballRef} className="projector-tile__ball" />
      <div className="projector-tile__card">
        <p className="projector-tile__name">{name ?? winner.id}</p>
      </div>
      {name && <p className="projector-tile__id">{winner.id}</p>}
    </div>
  )
}

export const WINNERS_PER_SCREEN = 10

const ALL_LANDED = () => true

/** One screen of a whole-batch reveal, in committed order: up to three large in a row, more in
 * the 5 × 2 grid (at most 10). Tile ``i`` shows once ``landed(i)``; ``ballRef(i)`` is where winner
 * ``i``'s lift lands. */
export function ProjectorWinnerGrid({
  winners,
  landed = ALL_LANDED,
  ballRef,
}: {
  winners: readonly Winner[]
  landed?: (index: number) => boolean
  ballRef?: (index: number) => Ref<HTMLSpanElement>
}) {
  if (winners.length > WINNERS_PER_SCREEN) {
    throw new Error(`a screen shows at most ${WINNERS_PER_SCREEN} winners`)
  }
  const size: TileSize = winners.length <= 3 ? 'few' : 'grid'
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

export type ProofKind = 'verified' | 'locked' | 'void'

/** The strip along the bottom: what was proved, and where anyone can check it. ``locked`` is
 * for a batch still counting down, with its fingerprint; ``void`` for a batch that was voided. */
export function ProofStrip({ checkUrl, kind = 'verified', fingerprint }: {
  checkUrl: string
  kind?: ProofKind
  fingerprint?: string
}) {
  const shown = checkUrl.replace(/^https?:\/\//, '')
  return (
    <footer className="proof-strip">
      <span className={`proof-strip__claim proof-strip__claim--${kind}`}>
        {kind === 'verified' && (
          <>
            <VerifiedIcon />
            Locked in before the public random number existed
          </>
        )}
        {kind === 'locked' && (
          <>
            <LockIcon />
            Locked in{fingerprint && ` · fingerprint ${fingerprint}`}
          </>
        )}
        {kind === 'void' && (
          <>
            <InfoIcon />
            The void stays in the public record
          </>
        )}
      </span>
      {/* Two lines, so an event's full address (a UUID) fits beside the claim, never cut off. */}
      <a className="proof-strip__link" href={checkUrl} target="_blank" rel="noreferrer">
        <span className="proof-strip__label">Check it yourself: </span>
        <span className="proof-strip__url">{shown}</span>
      </a>
    </footer>
  )
}
