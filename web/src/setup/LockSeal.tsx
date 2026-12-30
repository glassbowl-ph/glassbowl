import { useId } from 'react'

import { BALL, BOWL_PATH } from '../components/logoMark'

/** The wax's wavy edge: 26 ripples on a circle, with a slow wobble, as one polygon. */
const EDGE = Array.from({ length: 361 }, (_, step) => {
  const angle = (step / 360) * Math.PI * 2
  const radius = 93 + 4 * Math.sin(angle * 26) + 2 * Math.sin(angle * 5 + 1)
  return `${(100 + radius * Math.cos(angle)).toFixed(1)},${(100 + radius * Math.sin(angle)).toFixed(1)}`
}).join(' ')

/**
 * The lock step's seal: teal wax with the bowl mark, and ``text`` round its rim. Decorative (the
 * step's words say what locking does). ``stamping`` presses it down while the lock is on its way;
 * with reduced motion it just shows.
 */
export function LockSeal({ text, stamping = false }: { text: string; stamping?: boolean }) {
  const id = useId()
  const wax = `${id}-wax`
  const rim = `${id}-rim`
  return (
    <span className={stamping ? 'lock-seal lock-seal--stamping' : 'lock-seal'} aria-hidden="true">
      <svg viewBox="0 0 200 200">
        <defs>
          <radialGradient id={wax} cx="36%" cy="30%" r="80%">
            <stop offset="0" className="lock-seal__light" />
            <stop offset="0.5" className="lock-seal__mid" />
            <stop offset="1" className="lock-seal__deep" />
          </radialGradient>
          <path id={rim} d="M100,100 m-64,0 a64,64 0 1,1 128,0 a64,64 0 1,1 -128,0" />
        </defs>
        <polygon points={EDGE} fill={`url(#${wax})`} />
        <circle cx="100" cy="100" r="80" className="lock-seal__ring" />
        <circle cx="100" cy="100" r="50" className="lock-seal__ring lock-seal__ring--inner" />
        <text className="lock-seal__text">
          <textPath href={`#${rim}`} textLength="398" lengthAdjust="spacing">
            {text}
          </textPath>
        </text>
        <g className="lock-seal__mark" transform="translate(68,64) scale(2)">
          <path d={BOWL_PATH} />
          <circle cx={BALL.cx} cy={BALL.cy} r={BALL.r} />
        </g>
      </svg>
    </span>
  )
}
