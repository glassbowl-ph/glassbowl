import { Bowl } from '../bowl/Bowl'
import { WinnerBall } from '../bowl/WinnerBall'
import './MissedBall.css'

/** The 404's picture: a still bowl with one gold ball resting on the floor beside it, the one that
 * missed. Nothing moves, so it costs nothing and reads the same with reduced motion. */
export function MissedBall({ caption = 'This one missed the bowl.' }: { caption?: string }) {
  return (
    <figure className="missed-ball">
      <div className="missed-ball__scene">
        <Bowl size="mark" phase="idle" entries={40} className="missed-ball__bowl" />
        <WinnerBall landed size="large" className="missed-ball__ball" />
      </div>
      <figcaption className="missed-ball__tag">{caption}</figcaption>
    </figure>
  )
}
