import { Bowl } from '../bowl/Bowl'
import './StillBowl.css'

/** An error page's picture when nothing is missing, only late or failed: the small bowl, still.
 * Nothing moves, so it costs nothing and reads the same with reduced motion. */
export function StillBowl({ caption }: { caption?: string }) {
  return (
    <figure className="still-bowl">
      <Bowl size="mark" phase="idle" entries={40} className="still-bowl__bowl" />
      {caption && <figcaption className="still-bowl__tag">{caption}</figcaption>}
    </figure>
  )
}
