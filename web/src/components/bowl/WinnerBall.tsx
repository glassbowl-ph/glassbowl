import type { Ref } from 'react'

import './winner-ball.css'

type WinnerBallSize = 'small' | 'medium' | 'large'

/** A winner's gold ball in the page, or the empty slot it lands in: the target of the bowl's lift
 * everywhere (projector tile, console row, public record). Decorative. Without a `size` it takes
 * `--winner-ball-size` from its container (medium if that's unset). With reduced motion it doesn't
 * fade in itself: what holds it does (the projector tile). */
export function WinnerBall({
  landed,
  size,
  ref,
  className,
}: {
  landed: boolean
  size?: WinnerBallSize
  ref?: Ref<HTMLSpanElement>
  className?: string
}) {
  const classes = ['winner-ball', size && `winner-ball--${size}`, landed ? 'winner-ball--landed' : 'winner-ball--slot', className]
  return <span ref={ref} className={classes.filter(Boolean).join(' ')} aria-hidden="true" />
}
