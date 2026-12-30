import { type BowlCountData, bowlCountLines } from './words'

import './draw.css'

/** Who's in the bowl for the next batch, and who's left out this round:
 * "398 in the bowl · 10 winners and 1 redrawn entry left out". */
export function BowlCount({ count }: { count: BowlCountData }) {
  const [inTheBowl, leftOut] = bowlCountLines(count)
  return (
    <p className="bowl-count">
      <span className="bowl-count__in">{inTheBowl}</span>
      {leftOut && (
        <>
          <span className="bowl-count__sep"> · </span>
          <span className="bowl-count__out">{leftOut}</span>
        </>
      )}
    </p>
  )
}
