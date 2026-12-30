import { type ReactNode, useEffect, useRef, useState } from 'react'

import type { BatchStatus } from '../api'
import { Bowl } from '../components/bowl/Bowl'
import { useBatchBowl } from '../components/bowl/useBatchBowl'
import { WinnerBall } from '../components/bowl/WinnerBall'
import { type DrawLineState, DrawStatusLine, IllustrationTag } from '../components/draw/DrawStatusLine'
import { arrivingLine, nextBatchLine, numberInLine, waitingLine } from '../components/draw/words'
import { PauseIcon, PlayIcon, RedrawIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { TicketStub } from '../components/ui/TicketStub'
import { formatCount } from '../lib/counts'
import { useOnScreen } from '../lib/useOnScreen'
import { usePageVisible } from '../lib/usePageVisible'
import { useReducedMotion } from '../lib/useReducedMotion'
import { clock } from '../lib/time'
import { type DemoDraw, DEMO_DRAWS, type DemoStep, FIRST_STEP, nextStep, prizeLine, stepDuration } from './homeDemoSteps'

type Status = 'playing' | 'paused' | 'done'
type Demo = { run: number; step: DemoStep; status: Status }

/** Every loop's bowl settles into the same pile, so the engine's settled-pile cache serves every
 * loop after the first (each loop's count is over the panel's cap of balls drawn). */
const DEMO_SEED = 1

/**
 * The demo's clock: one timer at a time, and none while paused, finished, off screen, in a hidden
 * tab, or for someone who prefers reduced motion (then nothing plays: the first winner stands).
 */
function useDemo(onScreen: boolean) {
  const reducedMotion = useReducedMotion()
  const pageVisible = usePageVisible()
  const [demo, setDemo] = useState<Demo>({ run: 0, step: FIRST_STEP, status: 'playing' })
  const running = demo.status === 'playing' && onScreen && pageVisible && !reducedMotion

  useEffect(() => {
    const wait = stepDuration(demo.step)
    if (!running || wait === null) return
    const timer = setTimeout(
      () =>
        setDemo((current) => {
          const next = nextStep(current.step)
          return next ? { ...current, step: next } : { ...current, status: 'done' }
        }),
      wait,
    )
    return () => clearTimeout(timer)
  }, [running, demo.step])

  const landed = () =>
    setDemo((current) => (current.step.at === 'drawing' ? { ...current, step: { ...current.step, at: 'won' } } : current))

  const toggle = () =>
    setDemo((current) => {
      if (current.status === 'playing') return { ...current, status: 'paused' }
      if (current.status === 'paused') return { ...current, status: 'playing' }
      return { run: current.run + 1, step: FIRST_STEP, status: 'playing' }
    })

  if (reducedMotion) return { ...demo, step: { ...FIRST_STEP, at: 'won' as const }, still: true, running, landed, toggle }
  return { ...demo, still: false, running, landed, toggle }
}

/** The step as a batch, for the shared bowl: none before lock-in, locked in (its number due once it's
 * arriving), then revealed with its one winner. Held still while the clock is stopped, so a paused
 * demo doesn't keep shaking. */
function batchOf(step: DemoStep, draw: DemoDraw, running: boolean): { status: BatchStatus | null; due: boolean; winners: string[] } {
  switch (step.at) {
    case 'next':
      return { status: null, due: false, winners: [] }
    case 'locked':
    case 'arriving':
      return running ? { status: 'COMMITTED', due: step.at === 'arriving', winners: [] } : { status: null, due: false, winners: [] }
    default:
      return { status: 'REVEALED', due: true, winners: [draw.id] }
  }
}

/** The line over the bowl. The drand round is named only from lock-in on. */
function lineOf(step: DemoStep, draw: DemoDraw): { state: DrawLineState; text: ReactNode } {
  switch (step.at) {
    case 'next':
      return { state: 'rest', text: `${nextBatchLine({ withRound: draw.round, batch: draw.batch, winners: draw.winners })} · ${formatCount(draw.inBowl)} in the bowl` }
    case 'locked':
      return {
        state: 'waiting',
        text: (
          <>
            {waitingLine(draw.beaconRound)} · <b>{clock(step.left)}</b>
          </>
        ),
      }
    case 'arriving':
      return { state: 'waiting', text: arrivingLine(draw.beaconRound) }
    default:
      return { state: 'number', text: numberInLine(draw.beaconRound) }
  }
}

const CONTROL = {
  playing: { label: 'Pause demo', icon: <PauseIcon size={16} /> },
  paused: { label: 'Play demo', icon: <PlayIcon size={16} /> },
  done: { label: 'Play again', icon: <RedrawIcon size={16} /> },
} as const

/**
 * Screen 8.1's hero: an illustration of a draw, never a real one. The bowl rests, a batch locks in
 * and the bowl shakes while it waits for the public random number, then it settles and one winner
 * lifts into the ticket. Three batches, then it stops; the button pauses, plays and plays again.
 */
export function HomeDemo() {
  const stageRef = useRef<HTMLDivElement>(null)
  const { run, step, status, still, running, landed, toggle } = useDemo(useOnScreen(stageRef) ?? true)
  const draw = DEMO_DRAWS[step.loop]
  const drawing = step.at === 'drawing' || step.at === 'won'
  const won = step.at === 'won'
  const line = lineOf(step, draw)
  const control = CONTROL[status]
  const batch = useBatchBowl({
    ...batchOf(step, draw, running),
    drawKey: `${run}-${step.loop}`,
    pool: draw.inBowl,
    // Played live, with its lift; for reduced motion, shown as it stands.
    replay: !still,
  })

  return (
    <div
      ref={stageRef}
      className="home-demo"
      role="group"
      aria-label="Example draw: the bowl shakes while it waits for the public random number, then one winner is lifted out"
    >
      <DrawStatusLine state={line.state} live={running} className="home-demo__chip">
        {line.text}
      </DrawStatusLine>
      <TicketStub
        className={`home-demo__ticket${drawing ? ' home-demo__ticket--on' : ''}`}
        stubAt="start"
        decorativeStub
        stub={<WinnerBall ref={batch.refFor(0)} landed={won} size="medium" />}
      >
        {/* Not a live region: the illustration plays by itself, and its made-up winners shouldn't be read out. */}
        <div>
          <p className="home-demo__prize">{drawing ? prizeLine(draw) : ' '}</p>
          <p className="home-demo__name">{won ? draw.name : ' '}</p>
          <p className="home-demo__id">{won ? draw.id : ' '}</p>
        </div>
      </TicketStub>
      <Bowl
        className="home-demo__bowl"
        {...batch.bowl}
        onLanded={(index, id) => {
          batch.bowl.onLanded?.(index, id)
          landed()
        }}
        seed={DEMO_SEED}
      />
      <IllustrationTag className="home-demo__tag" />
      {!still && (
        <Button variant="secondary" size="small" className="home-demo__control" onClick={toggle}>
          {control.icon}
          {control.label}
        </Button>
      )}
    </div>
  )
}
