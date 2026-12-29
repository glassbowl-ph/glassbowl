import type { ReactNode } from 'react'

import { ILLUSTRATION_TAG } from './words'
import './draw.css'

/** Where an illustrated batch is, as its dot shows it: before lock-in (``rest``), locked in
 * (``locked``), waiting for its number (``waiting``: the dot pulses), the number in (``number``),
 * winners drawn (``drawn``), or checked (``checked``). */
export type DrawLineState = 'rest' | 'locked' | 'waiting' | 'number' | 'drawn' | 'checked'

/**
 * The status pill over an illustrated draw (the home page's demo, how it works' stage): a dot for
 * ``state`` and the line. The waiting dot pulses only while ``live`` (on screen and playing), and
 * never with reduced motion. ``status`` makes it a live region.
 */
export function DrawStatusLine({
  state,
  live = false,
  status = false,
  className,
  children,
}: {
  state: DrawLineState
  live?: boolean
  status?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <p
      className={className ? `draw-status-line ${className}` : 'draw-status-line'}
      data-state={state}
      data-live={live || undefined}
      role={status ? 'status' : undefined}
    >
      <span className="draw-status-line__dot" aria-hidden="true" />
      <span>{children}</span>
    </p>
  )
}

/** "Illustration · not a real draw", on every animation that isn't a real draw. */
export function IllustrationTag({ className }: { className?: string }) {
  return <span className={className ? `illustration-tag ${className}` : 'illustration-tag'}>{ILLUSTRATION_TAG}</span>
}
