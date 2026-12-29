import { useEffect, useRef } from 'react'

import { usePageVisible } from '../../lib/usePageVisible'
import { useReducedMotion } from '../../lib/useReducedMotion'
import { type Theme, useTheme } from '../../theme/theme'
import { BowlAnimator, type BowlCallbacks } from './animator'
import type { BowlPhase, BowlSize } from './engine'
import './bowl.css'

export type BowlProps = {
  /** The real pool size (the bowl draws at most its size's cap of balls). */
  entries: number
  /** idle: still, one frame (the static variant); waiting: shakes; settling: stops shaking and
   * settles; revealing: settles if needed, then lifts the winners not lifted yet; done: no flight,
   * landed winners gone. */
  phase: BowlPhase
  /** Entry IDs as they stand, in committed order: only revealed, real winners. An ID the bowl
   * hasn't lifted yet, new or in place of another (a redraw), lifts into its position. */
  winners?: readonly string[]
  /** Where winner `index` lands (its WinnerBall); null: it rises over the bowl instead. */
  targetOf?: (index: number) => Element | null
  /** Once per lift, in the order lifted, with the position and the ID landed there; guaranteed by
   * timers even when nothing is drawn. */
  onLanded?: (index: number, id: string) => void
  /** A new pool (a new batch, a demo loop): refill and forget what was lifted. */
  drawKey?: string
  /** 'stage' (projector: shrinks to make room), 'panel' (default), 'mark' (small, static). */
  size?: BowlSize
  /** A repaint trigger when an ancestor pins a theme the document doesn't (the projector, /design). */
  scheme?: Theme
  /** Set: the bowl is an image with this name. Unset: decoration, hidden from assistive tech. */
  label?: string
  seed?: number
  className?: string
}

const NO_WINNERS: readonly string[] = []
const NO_TARGET = () => null
const IGNORE = () => {}
const DEFAULT_SEED = 23

/**
 * The fishbowl (canvas), pile and lifts driven by `BowlAnimator`. Decorative: it never gates
 * content, since every winner lands on a timer. Server-safe: the canvas is only touched in effects.
 */
export function Bowl({
  entries,
  phase,
  winners = NO_WINNERS,
  targetOf,
  onLanded,
  drawKey = '',
  size = 'panel',
  scheme,
  label,
  seed = DEFAULT_SEED,
  className,
}: BowlProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const animatorRef = useRef<BowlAnimator | null>(null)
  const callbacksRef = useRef<BowlCallbacks>({ targetOf: NO_TARGET, onLanded: IGNORE })
  const reducedMotion = useReducedMotion()
  const pageVisible = usePageVisible()
  const { theme } = useTheme()

  useEffect(() => {
    callbacksRef.current = { targetOf: targetOf ?? NO_TARGET, onLanded: onLanded ?? IGNORE }
  })

  useEffect(() => {
    const host = hostRef.current
    const canvas = canvasRef.current
    if (!host || !canvas) return
    const animator = new BowlAnimator(host, canvas, () => callbacksRef.current)
    animatorRef.current = animator
    const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => animator.resize())
    resizes?.observe(host)
    const visibility =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => animator.setOnScreen(entries.at(-1)?.isIntersecting ?? true))
    visibility?.observe(host)
    return () => {
      resizes?.disconnect()
      visibility?.disconnect()
      animator.dispose()
      animatorRef.current = null
    }
  }, [])

  // A fresh `winners` array with the same IDs changes nothing: the animator compares them.
  useEffect(() => {
    animatorRef.current?.sync({ entries, size, seed, drawKey, phase, winners, reducedMotion })
  }, [entries, size, seed, drawKey, phase, winners, reducedMotion])

  useEffect(() => {
    animatorRef.current?.setPageVisible(pageVisible)
  }, [pageVisible])

  useEffect(() => {
    animatorRef.current?.restyle()
  }, [theme, scheme])

  const classes = ['bowl', `bowl--${size}`, className].filter(Boolean).join(' ')
  const naming = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true }
  return (
    <div ref={hostRef} className={classes} {...naming}>
      <canvas ref={canvasRef} className="bowl__canvas" />
    </div>
  )
}
