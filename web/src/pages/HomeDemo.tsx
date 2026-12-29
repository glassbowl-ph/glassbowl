import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'

import { Bowl } from '../components/bowl/Bowl'
import type { BowlPhase } from '../components/bowl/engine'
import { WinnerBall } from '../components/bowl/WinnerBall'
import { PauseIcon, PlayIcon, RedrawIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { TicketStub } from '../components/ui/TicketStub'
import { usePageVisible } from '../lib/usePageVisible'
import { useReducedMotion } from '../lib/useReducedMotion'
import { type DemoDraw, DEMO_DRAWS, type DemoStep, FIRST_STEP, nextStep, stepDuration } from './homeDemoSteps'

type Status = 'playing' | 'paused' | 'done'
type Demo = { run: number; step: DemoStep; status: Status }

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

/** Whether ``ref``'s element is on screen; yes until known. */
function useOnScreen(ref: RefObject<Element | null>): boolean {
  const [onScreen, setOnScreen] = useState(true)
  useEffect(() => {
    const element = ref.current
    if (!element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => setOnScreen(entries.at(-1)?.isIntersecting ?? true))
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return onScreen
}

const fmt = (n: number) => n.toLocaleString('en-US')

/** The chip over the bowl. The drand round is named only from lock-in on. */
function chipOf(step: DemoStep, draw: DemoDraw): { state: 'rest' | 'locked' | 'in'; text: ReactNode } {
  const round = <b>#{fmt(draw.round)}</b>
  switch (step.at) {
    case 'next':
      return { state: 'rest', text: `Next: ${draw.batch} · not locked in yet · ${fmt(draw.inBowl)} in the bowl` }
    case 'locked':
      return {
        state: 'locked',
        text: (
          <>
            Locked in · waiting for public random number {round} · <b>0:0{step.left}</b>
          </>
        ),
      }
    case 'arriving':
      return { state: 'locked', text: <>Locked in · public random number {round} arriving now…</> }
    default:
      return { state: 'in', text: <>Public random number (drand round {round}) is in</> }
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
  const slotRef = useRef<HTMLSpanElement>(null)
  const { run, step, status, still, running, landed, toggle } = useDemo(useOnScreen(stageRef))
  const draw = DEMO_DRAWS[step.loop]
  const drawing = step.at === 'drawing' || step.at === 'won'
  const won = step.at === 'won'
  const chip = chipOf(step, draw)
  const control = CONTROL[status]

  let phase: BowlPhase = 'idle'
  if (!still && drawing) phase = 'revealing'
  else if (running && (step.at === 'locked' || step.at === 'arriving')) phase = 'waiting'

  return (
    <div
      ref={stageRef}
      className="home-demo"
      role="group"
      aria-label="Example draw: the bowl shakes while it waits for the public random number, then one winner is lifted out"
    >
      <p className={`home-demo__chip home-demo__chip--${chip.state}${running ? ' home-demo__chip--live' : ''}`}>
        <span className="home-demo__dot" aria-hidden="true" />
        <span>{chip.text}</span>
      </p>
      <TicketStub
        className={`home-demo__ticket${drawing ? ' home-demo__ticket--on' : ''}`}
        stubAt="start"
        decorativeStub
        stub={<WinnerBall ref={slotRef} landed={won} size="medium" />}
      >
        <div aria-live="polite" aria-atomic="true">
          <p className="home-demo__prize">{drawing ? draw.prize : ' '}</p>
          <p className="home-demo__name">{won ? draw.name : ' '}</p>
          <p className="home-demo__id">{won ? draw.id : ' '}</p>
        </div>
      </TicketStub>
      <Bowl
        className="home-demo__bowl"
        entries={draw.inBowl}
        phase={phase}
        winners={!still && drawing ? [draw.id] : []}
        targetOf={() => slotRef.current}
        onLanded={landed}
        drawKey={`${run}-${step.loop}`}
        seed={step.loop + 1}
      />
      <p className="home-demo__tag">Illustration · not a real draw</p>
      {!still && (
        <Button variant="secondary" size="small" className="home-demo__control" onClick={toggle}>
          {control.icon}
          {control.label}
        </Button>
      )}
    </div>
  )
}
