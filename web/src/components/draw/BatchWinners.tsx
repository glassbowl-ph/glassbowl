import { Fragment, type ReactNode } from 'react'

import './draw.css'

/** A winning place: who holds it, after the entries redrawn from it, first one first. */
type WinnerChain = { id: string; replaced: readonly string[] }

/** The entries redrawn from a place before its winner, each struck through and followed by an
 * arrow: "~~GB-0017~~ →". Screen readers hear "GB-0017 redrawn, replaced by". */
export function RedrawChain({ replaced }: { replaced: readonly string[] }) {
  return replaced.map((earlier) => (
    <Fragment key={earlier}>
      <s className="batch-winners__redrawn">{earlier}</s>
      <span className="visually-hidden"> redrawn, replaced by </span>
      <span className="batch-winners__arrow" aria-hidden="true">
        →
      </span>
    </Fragment>
  ))
}

/** A batch's winners in committed order, each after the entries it replaced:
 * "~~GB-0017~~ → GB-0122". Screen readers hear "GB-0017 redrawn, replaced by GB-0122".
 *
 * With ``ball``, each place is a chip led by its ball (a ``WinnerBall``, the bowl's lift target),
 * as on the public record; a place not ``landed`` yet keeps its room but hides its ID, from screen
 * readers too, until its ball lands. */
export function BatchWinners({
  winners,
  ball,
  landed,
}: {
  winners: readonly WinnerChain[]
  ball?: (index: number) => ReactNode
  landed?: (index: number) => boolean
}) {
  return (
    <ul className={ball ? 'batch-winners batch-winners--chips' : 'batch-winners'}>
      {winners.map((winner, index) => {
        const shown = landed?.(index) ?? true
        return (
          <li key={winner.id} className={shown ? 'batch-winners__place' : 'batch-winners__place batch-winners__place--pending'}>
            {ball?.(index)}
            <span className="batch-winners__who">
              <RedrawChain replaced={winner.replaced} />
              <span className="batch-winners__id">{winner.id}</span>
            </span>
          </li>
        )
      })}
    </ul>
  )
}
