import { clock } from '../../lib/time'

import './draw.css'

/** Seconds to a locked-in batch's random number: "0:04", then "Arriving now…" once it's due (never
 * "about 0 seconds"). Not a live region: it ticks every second, and the page announces the state
 * changes instead. */
export function Countdown({ secondsLeft, size }: { secondsLeft: number; size: 'stage' | 'panel' }) {
  const due = secondsLeft <= 0
  const classes = ['countdown', `countdown--${size}`, due && 'countdown--due'].filter(Boolean)
  return (
    <p className={classes.join(' ')} aria-live="off">
      {due ? 'Arriving now…' : clock(secondsLeft)}
    </p>
  )
}
