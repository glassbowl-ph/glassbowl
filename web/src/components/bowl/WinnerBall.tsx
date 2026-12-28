import type { Ref } from 'react'

import './winner-ball.css'

export type WinnerBallSize = 'small' | 'medium' | 'large'

/** A winner's gold ball in the page, or the empty slot it lands in: the target of the bowl's lift
 * everywhere (projector tile, console row, public record). Decorative. */
export function WinnerBall({
  landed,
  size = 'medium',
  ref,
  className,
}: {
  landed: boolean
  size?: WinnerBallSize
  ref?: Ref<HTMLSpanElement>
  className?: string
}) {
  const classes = ['winner-ball', `winner-ball--${size}`, landed ? 'winner-ball--landed' : 'winner-ball--slot', className]
  return <span ref={ref} className={classes.filter(Boolean).join(' ')} aria-hidden="true" />
}
