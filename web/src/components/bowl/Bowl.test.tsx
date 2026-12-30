import { act, cleanup, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import bowlCss from './bowl.css?raw'
import { BowlAnimator } from './animator'
import { Bowl } from './Bowl'
import { FISHBOWL } from './engine'
import { DEFAULT_TIMINGS, MAX_LIFT_SPREAD_MS } from './timings'
import { WinnerBall } from './WinnerBall'

const WINNERS = ['GB-0088', 'GB-0242', 'GB-0019']
const { lift, stagger } = DEFAULT_TIMINGS

/** A device that prefers reduced motion (or not), as ``matchMedia`` reports it. */
function prefersReducedMotion(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query === '(prefers-reduced-motion: reduce)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

/** Counts the animator's refills (a new pile). */
const refills = () => vi.spyOn(BowlAnimator.prototype as unknown as { refill: () => void }, 'refill')

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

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

describe('winners land on timers, with no canvas', () => {
  test('a big batch lands within the capped spread, not a stagger per winner', () => {
    const onLanded = vi.fn()
    const many = Array.from({ length: 200 }, (_, i) => `GB-${String(i + 1).padStart(4, '0')}`)
    render(<Bowl entries={409} phase="revealing" winners={many} onLanded={onLanded} />)
    advance(MAX_LIFT_SPREAD_MS + lift)
    expect(onLanded).toHaveBeenCalledTimes(200)
    expect(onLanded.mock.calls.at(-1)).toEqual([199, 'GB-0200'])
  })

  test('in order, each by stagger × i + lift, while revealing', () => {
    const onLanded = vi.fn()
    render(<Bowl entries={409} phase="revealing" winners={WINNERS} onLanded={onLanded} />)
    advance(lift - 1)
    expect(onLanded).not.toHaveBeenCalled()
    advance(1)
    expect(onLanded.mock.calls).toEqual([[0, 'GB-0088']])
    advance(stagger)
    expect(onLanded.mock.calls).toEqual([[0, 'GB-0088'], [1, 'GB-0242']])
    advance(stagger)
    expect(onLanded.mock.calls).toEqual([[0, 'GB-0088'], [1, 'GB-0242'], [2, 'GB-0019']])
    advance(10_000)
    expect(onLanded).toHaveBeenCalledTimes(3)
  })

  test('not while the bowl is waiting for its random number', () => {
    const onLanded = vi.fn()
    render(<Bowl entries={409} phase="waiting" winners={WINNERS} onLanded={onLanded} />)
    advance(10_000)
    expect(onLanded).not.toHaveBeenCalled()
  })

  test('at once and in order with reduced motion', () => {
    prefersReducedMotion(true)
    const onLanded = vi.fn()
    render(<Bowl entries={409} phase="revealing" winners={WINNERS} onLanded={onLanded} />)
    expect(onLanded.mock.calls).toEqual([[0, 'GB-0088'], [1, 'GB-0242'], [2, 'GB-0019']])
  })

  test('at once and in order when the batch is already done', () => {
    const onLanded = vi.fn()
    render(<Bowl entries={409} phase="done" winners={WINNERS} onLanded={onLanded} />)
    expect(onLanded.mock.calls).toEqual([[0, 'GB-0088'], [1, 'GB-0242'], [2, 'GB-0019']])
  })

  test('only the new ones when more winners are revealed', () => {
    const onLanded = vi.fn()
    const { rerender } = render(<Bowl entries={409} phase="revealing" winners={WINNERS.slice(0, 1)} onLanded={onLanded} />)
    advance(lift)
    rerender(<Bowl entries={409} phase="revealing" winners={WINNERS} onLanded={onLanded} />)
    advance(lift + stagger)
    expect(onLanded.mock.calls).toEqual([[0, 'GB-0088'], [1, 'GB-0242'], [2, 'GB-0019']])
  })

  test('again for a new draw', () => {
    const onLanded = vi.fn()
    const { rerender } = render(
      <Bowl entries={409} phase="revealing" winners={WINNERS} drawKey="batch-3" onLanded={onLanded} />,
    )
    advance(lift + 2 * stagger)
    rerender(<Bowl entries={409} phase="revealing" winners={WINNERS} drawKey="batch-4" onLanded={onLanded} />)
    advance(lift + 2 * stagger)
    expect(onLanded.mock.calls).toEqual([[0, 'GB-0088'], [1, 'GB-0242'], [2, 'GB-0019'], [0, 'GB-0088'], [1, 'GB-0242'], [2, 'GB-0019']])
  })

  test('a redraw lifts only the new ID, into the place it takes, without refilling the bowl', () => {
    const onLanded = vi.fn()
    const refill = refills()
    const { rerender } = render(<Bowl entries={409} phase="revealing" winners={WINNERS} drawKey="batch-3" onLanded={onLanded} />)
    advance(lift + 2 * stagger)
    onLanded.mockClear()
    // The round's count drops as winners leave; the same pool goes on.
    const redrawn = [WINNERS[0], 'GB-0404', WINNERS[2]]
    rerender(<Bowl entries={405} phase="revealing" winners={redrawn} drawKey="batch-3" onLanded={onLanded} />)
    advance(lift - 1)
    expect(onLanded).not.toHaveBeenCalled()
    advance(1)
    expect(onLanded.mock.calls).toEqual([[1, 'GB-0404']])
    advance(10_000)
    expect(onLanded).toHaveBeenCalledTimes(1)
    expect(refill).toHaveBeenCalledTimes(1) // when it opened
  })

  test('between draws a count that arrives late refills the bowl; from lock-in, never', () => {
    const refill = refills()
    const { rerender } = render(<Bowl entries={40} phase="idle" drawKey="next" />)
    rerender(<Bowl entries={100} phase="idle" drawKey="next" />)
    expect(refill).toHaveBeenCalledTimes(2)
    rerender(<Bowl entries={2000} phase="idle" drawKey="next" />) // the panel's cap: 120 balls
    rerender(<Bowl entries={5000} phase="idle" drawKey="next" />) // still 120
    expect(refill).toHaveBeenCalledTimes(3)
    rerender(<Bowl entries={100} phase="waiting" drawKey="next" />)
    rerender(<Bowl entries={100} phase="revealing" winners={WINNERS} drawKey="next" />)
    advance(lift)
    rerender(<Bowl entries={97} phase="revealing" winners={WINNERS} drawKey="next" />)
    expect(refill).toHaveBeenCalledTimes(3)
  })

  test('the same IDs in a fresh array change nothing', () => {
    const onLanded = vi.fn()
    const { rerender } = render(<Bowl entries={409} phase="revealing" winners={WINNERS} onLanded={onLanded} />)
    advance(lift + 2 * stagger)
    rerender(<Bowl entries={409} phase="revealing" winners={[...WINNERS]} onLanded={onLanded} />)
    advance(10_000)
    expect(onLanded).toHaveBeenCalledTimes(3)
  })

  test('never after the bowl is gone', () => {
    const onLanded = vi.fn()
    const { unmount } = render(<Bowl entries={409} phase="revealing" winners={WINNERS} onLanded={onLanded} />)
    advance(lift)
    unmount()
    advance(10_000)
    expect(onLanded.mock.calls).toEqual([[0, 'GB-0088']])
  })
})

test('with a label the bowl is an image of that name; without, decoration', () => {
  render(<Bowl entries={409} phase="idle" label="409 entries in the bowl" />)
  expect(screen.getByRole('img', { name: '409 entries in the bowl' })).toBeDefined()
  cleanup()
  const { container } = render(<Bowl entries={409} phase="idle" />)
  expect(screen.queryByRole('img')).toBeNull()
  expect(container.firstElementChild?.getAttribute('aria-hidden')).toBe('true')
})

test('renders on the server', () => {
  vi.unstubAllGlobals()
  expect(() => renderToString(<Bowl entries={409} phase="idle" />)).not.toThrow()
  expect(renderToString(<Bowl entries={409} phase="idle" size="mark" />)).toContain('bowl bowl--mark')
})

test("the bowl's box has the fishbowl's aspect ratio", () => {
  const [, width, height] = /aspect-ratio:\s*([\d.]+)\s*\/\s*([\d.]+)/.exec(bowlCss) ?? []
  const { box } = FISHBOWL
  expect(Number(width)).toBeCloseTo(box.x1 - box.x0, 1)
  expect(Number(height)).toBeCloseTo(box.y1 - box.y0, 1)
})

test('a winner ball is an empty slot until it lands, then gold', () => {
  const { container, rerender } = render(<WinnerBall landed={false} />)
  const ball = container.firstElementChild
  expect(ball?.className).toContain('winner-ball--slot')
  rerender(<WinnerBall landed />)
  expect(ball?.className).toContain('winner-ball--landed')
  expect(ball?.className).not.toContain('winner-ball--slot')
})
