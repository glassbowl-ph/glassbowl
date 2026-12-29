import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { HomeDemo } from './HomeDemo'
import { DEMO_LOOPS, type DemoStep, FIRST_STEP, nextStep, stepDuration } from './homeDemoSteps'

/** A device that prefers reduced motion (or not), as ``matchMedia`` reports it. */
function prefersReducedMotion(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query === '(prefers-reduced-motion: reduce)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

/** Moves the clock on by ``ms``, letting React render (and set the next timer) every 100 ms. */
function advance(ms: number) {
  for (let left = ms; left > 0; left -= 100) {
    act(() => {
      vi.advanceTimersByTime(Math.min(100, left))
    })
  }
}

/** Moves the clock on until ``done`` (at most a minute), and says whether it got there. */
function advanceUntil(done: () => boolean): boolean {
  for (let waited = 0; waited < 60_000 && !done(); waited += 100) advance(100)
  return done()
}

const chip = () => screen.getByRole('group').querySelector('.home-demo__chip')?.textContent
/** Long enough for the lift to land. */
const A_LIFT = 2000

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  prefersReducedMotion(false)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the steps of a loop', () => {
  test('rest, a three-second countdown, the number arriving, the lift, the winner', () => {
    const steps: DemoStep[] = [FIRST_STEP]
    for (let step = nextStep(FIRST_STEP); step && step.loop === 0; step = nextStep(step)) steps.push(step)
    expect(steps.map((s) => (s.at === 'locked' ? `locked ${s.left}` : s.at))).toEqual([
      'next',
      'locked 3',
      'locked 2',
      'locked 1',
      'arriving',
      'drawing',
      'won',
    ])
    expect(steps.map(stepDuration)).toEqual([1800, 1000, 1000, 1000, 400, null, 3600])
  })

  test('the last loop ends the demo', () => {
    expect(nextStep({ loop: DEMO_LOOPS - 1, at: 'won', left: 3 })).toBeNull()
    expect(nextStep({ loop: 0, at: 'won', left: 3 })).toEqual({ loop: 1, at: 'next', left: 3 })
  })
})

test('an illustration, labelled as one, that names the drand round only from lock-in', () => {
  render(<HomeDemo />)
  expect(screen.getByText('Illustration · not a real draw')).toBeDefined()
  expect(chip()).toBe('Next: Round 1 · batch 1 · 1 winner · not locked in yet · 409 in the bowl')
  expect(chip()).not.toMatch(/#/)
  advance(1800)
  expect(chip()).toBe('Locked in · waiting for public random number #24,815,201 · 0:03')
  advance(1000)
  expect(chip()).toMatch(/· 0:02$/)
  advance(2000)
  expect(chip()).toBe('Locked in · public random number #24,815,201 arriving now…')
  advance(400)
  expect(chip()).toBe('Public random number (drand round #24,815,201) is in')
  // The name is written only once the ball lands.
  expect(screen.queryByText('Marco Dela Cruz')).toBeNull()
  advance(A_LIFT)
  expect(screen.getByText('Marco Dela Cruz')).toBeDefined()
  expect(screen.getByText('GB-0067')).toBeDefined()
})

test('plays three draws, then stops with no timer left, and plays again on request', () => {
  render(<HomeDemo />)
  for (const name of ['Marco Dela Cruz', 'Grace Okonkwo', 'Isabel Cruz']) {
    expect(advanceUntil(() => screen.queryByText(name) !== null)).toBe(true)
  }
  expect(advanceUntil(() => screen.queryByRole('button', { name: 'Play again' }) !== null)).toBe(true)
  expect(screen.getByText('Isabel Cruz')).toBeDefined()
  expect(vi.getTimerCount()).toBe(0)
  advance(60_000)
  expect(screen.getByText('Isabel Cruz')).toBeDefined()

  act(() => screen.getByRole('button', { name: 'Play again' }).click())
  expect(chip()).toMatch(/^Next: Round 1/)
  expect(screen.getByRole('button', { name: 'Pause demo' })).toBeDefined()
})

test('pausing stops every timer; playing carries on from the same step', () => {
  render(<HomeDemo />)
  advance(1800)
  act(() => screen.getByRole('button', { name: 'Pause demo' }).click())
  expect(vi.getTimerCount()).toBe(0)
  advance(60_000)
  expect(chip()).toMatch(/· 0:03$/)
  act(() => screen.getByRole('button', { name: 'Play demo' }).click())
  advance(1000)
  expect(chip()).toMatch(/· 0:02$/)
})

test('leaves no timer behind when it goes', () => {
  const { unmount } = render(<HomeDemo />)
  advance(1800 + 3000 + 400 + 500) // mid-lift
  unmount()
  expect(vi.getTimerCount()).toBe(0)
})

test('with reduced motion nothing plays: the first winner stands, with no button', () => {
  prefersReducedMotion(true)
  render(<HomeDemo />)
  expect(screen.getByText('Marco Dela Cruz')).toBeDefined()
  expect(chip()).toBe('Public random number (drand round #24,815,201) is in')
  expect(screen.queryByRole('button')).toBeNull()
  expect(vi.getTimerCount()).toBe(0)
})
