import { useEffect, useRef, useState } from 'react'

import { ProjectorPool } from '../components/presenter/ProjectorPool'
import { usePageVisible } from '../lib/usePageVisible'
import { useReducedMotion } from '../lib/useReducedMotion'

/** Three batches the preview cycles through: each winner's name, then its public ID. */
const BATCHES = [
  [
    ['Table 4 – Santos', 'GB-0412'],
    ['Booth 12', 'GB-0904'],
    ['Front desk', 'GB-1277'],
  ],
  [
    ['M. Reyes', 'GB-0015'],
    ['Choir', 'GB-0266'],
    ['Stall 7', 'GB-0318'],
  ],
  [
    ['K. Tan', 'GB-0019'],
    ['Café', 'GB-0187'],
    ['J. Cruz', 'GB-0402'],
  ],
] as const

/** Seconds per batch: a three-second countdown, then the winners held. */
const CYCLE = 9
const COUNTDOWN = 3
/** The preview plays three batches through once, then waits for "Play the draw again". */
const LAST_TICK = CYCLE * BATCHES.length + COUNTDOWN
/** Where it rests, and starts: the first batch's winners on screen. */
const RESTING_TICK = COUNTDOWN

/** The ticking clock behind the preview: one tick a second while playing, paused while the tab
 * is hidden, and never running when the person prefers reduced motion. */
function usePreviewClock() {
  const still = useReducedMotion()
  const [tick, setTick] = useState(RESTING_TICK)
  const [paused, setPaused] = useState(false)
  const visible = usePageVisible()
  const current = useRef(tick)
  useEffect(() => {
    current.current = tick
  }, [tick])

  useEffect(() => {
    if (paused || !visible || still) return
    const timer = setInterval(() => {
      const next = current.current + 1
      if (next < LAST_TICK) {
        setTick(next)
      } else {
        setTick(RESTING_TICK)
        setPaused(true)
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [paused, visible, still])

  const toggle = () => {
    if (paused) setTick(0)
    setPaused(!paused)
  }
  return { tick, paused, toggle, still }
}

/** Screen 8.1's projector, playing a draw: a batch locks in and counts down, the pool shakes,
 * then gold balls lift and the winners appear, three batches in turn. Pause stops it; once it
 * has played through, "Play the draw again" restarts it. */
export function HomePreview() {
  const { tick, paused, toggle, still } = usePreviewClock()
  const batch = Math.floor(tick / CYCLE) % BATCHES.length
  const phase = tick % CYCLE
  const counting = phase < COUNTDOWN
  return (
    <div className="home-preview-wrap">
      <figure className="home-preview theme-dark" aria-label="The projector during a draw">
        <div className="home-preview__top">
          <p className="home-preview__eyebrow">Round 2 · Door prizes · Batch {batch + 2} of 4</p>
          <span className="home-preview__live">
            <span className="home-preview__dot" aria-hidden="true" />
            Live
          </span>
        </div>
        {counting ? (
          <div className="home-preview__countdown">
            <p className="home-preview__locked">Locked in</p>
            <p className="home-preview__drawing">
              Drawing in <span>0:0{COUNTDOWN - phase}</span>
            </p>
          </div>
        ) : (
          // Keyed by batch, so each new batch replays its entrance.
          <ul key={batch} className="home-preview__winners">
            {BATCHES[batch].map(([name, id]) => (
              <li key={id}>
                <span className="home-preview__ball" aria-hidden="true" />
                <span className="home-preview__name">{name}</span>
                <span className="home-preview__id">{id}</span>
              </li>
            ))}
          </ul>
        )}
        {/* The presenter's own pool, where its countdown and winners screens put it. */}
        <ProjectorPool
          className={[
            'home-preview__pool',
            counting ? 'home-preview__pool--countdown' : 'home-preview__pool--winners',
            phase === COUNTDOWN - 1 && 'home-preview__pool--shake',
          ]
            .filter(Boolean)
            .join(' ')}
        />
      </figure>
      {/* With reduced motion the preview stays still, so there's nothing to play or pause. */}
      {!still && (
        <button type="button" className="home-preview__replay" onClick={toggle}>
          {paused ? 'Play the draw again' : 'Pause'}
        </button>
      )}
    </div>
  )
}
