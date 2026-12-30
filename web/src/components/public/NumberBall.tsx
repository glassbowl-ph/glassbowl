import './NumberBall.css'

type NumberBallSize = 'small' | 'medium' | 'large' | 'xlarge'

/** An off-white ball from the bowl with a number on it: a step's or a group's number on the public
 * pages. Decorative, since the heading beside it says the same; ``current`` rings it in the brand
 * colour (the step being shown). */
export function NumberBall({
  n,
  size = 'medium',
  current = false,
  className,
}: {
  n: number
  size?: NumberBallSize
  current?: boolean
  className?: string
}) {
  const classes = ['number-ball', `number-ball--${size}`, current && 'number-ball--current', className]
  return (
    <span className={classes.filter(Boolean).join(' ')} aria-hidden="true">
      {n}
    </span>
  )
}
