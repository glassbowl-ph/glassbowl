import type { CSSProperties, Ref } from 'react'

import { WinnerBall, type WinnerBallSize } from '../bowl/WinnerBall'
import { InfoIcon, LockIcon, VerifiedIcon } from '../icons'
import type { Winner } from '../ui/cards'
import './projector.css'

/** The large-display pieces of the presenter window (#21). They size with the viewport (see
 * ``.projector`` in components.css). On a dark projector a winner's name is gold on the stage; on
 * a light one it sits in ink on a gold tile, as gold text on white is unreadable. */

/** How big a winner stands: alone (one at a time), up to three in a row, or the 5 × 2 grid. */
export type TileSize = 'one' | 'few' | 'grid'

const BALL_SIZE: Record<TileSize, WinnerBallSize> = { one: 'large', few: 'medium', grid: 'small' }

/** One winner: its gold ball, then the name, with the public ID below in mono. Without a name
 * (signed out, or no label column) the ID stands in its place. ``order`` staggers the reveal.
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
      <WinnerBall landed={landed} size={BALL_SIZE[size]} ref={ballRef} className="projector-tile__ball" />
      <div className="projector-tile__card">
        <p className="projector-tile__name">{name ?? winner.id}</p>
        {name && <p className="projector-tile__id">{winner.id}</p>}
      </div>
    </div>
  )
}

export const WINNERS_PER_SCREEN = 10

/** One screen of a whole-batch reveal, in committed order: up to three large in a row, more in
 * the 5 × 2 grid (at most 10). The first ``landed`` tiles show; ``ballRef(i)`` is where winner
 * ``i``'s lift lands. */
export function ProjectorWinnerGrid({
  winners,
  landed = winners.length,
  ballRef,
}: {
  winners: readonly Winner[]
  landed?: number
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
          <ProjectorWinner winner={winner} size={size} order={i} landed={i < landed} ballRef={ballRef?.(i)} />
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
            Locked in before the random number existed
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
