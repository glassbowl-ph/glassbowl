import { Fragment } from 'react'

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
 * "~~GB-0017~~ → GB-0122". Screen readers hear "GB-0017 redrawn, replaced by GB-0122". */
export function BatchWinners({ winners }: { winners: readonly WinnerChain[] }) {
  return (
    <ul className="batch-winners">
      {winners.map((winner) => (
        <li key={winner.id} className="batch-winners__place">
          <RedrawChain replaced={winner.replaced} />
          <span className="batch-winners__id">{winner.id}</span>
        </li>
      ))}
    </ul>
  )
}
