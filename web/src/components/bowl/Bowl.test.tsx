import { act, cleanup, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import bowlCss from './bowl.css?raw'
import { Bowl } from './Bowl'
import { FISHBOWL } from './engine'
import { DEFAULT_TIMINGS } from './timings'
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
  test('in order, each by stagger × i + lift, while revealing', () => {
    const onLanded = vi.fn()
    render(<Bowl entries={409} phase="revealing" winners={WINNERS} onLanded={onLanded} />)
    advance(lift - 1)
    expect(onLanded).not.toHaveBeenCalled()
    advance(1)
    expect(onLanded.mock.calls).toEqual([[0]])
    advance(stagger)
    expect(onLanded.mock.calls).toEqual([[0], [1]])
    advance(stagger)
    expect(onLanded.mock.calls).toEqual([[0], [1], [2]])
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
    expect(onLanded.mock.calls).toEqual([[0], [1], [2]])
  })

  test('at once and in order when the batch is already done', () => {
    const onLanded = vi.fn()
    render(<Bowl entries={409} phase="done" winners={WINNERS} onLanded={onLanded} />)
    expect(onLanded.mock.calls).toEqual([[0], [1], [2]])
  })

  test('only the new ones when more winners are revealed', () => {
    const onLanded = vi.fn()
    const { rerender } = render(<Bowl entries={409} phase="revealing" winners={WINNERS.slice(0, 1)} onLanded={onLanded} />)
    advance(lift)
    rerender(<Bowl entries={409} phase="revealing" winners={WINNERS} onLanded={onLanded} />)
    advance(lift + stagger)
    expect(onLanded.mock.calls).toEqual([[0], [1], [2]])
  })

  test('again for a new draw', () => {
    const onLanded = vi.fn()
    const { rerender } = render(
      <Bowl entries={409} phase="revealing" winners={WINNERS} drawKey="batch-3" onLanded={onLanded} />,
    )
    advance(lift + 2 * stagger)
    rerender(<Bowl entries={409} phase="revealing" winners={WINNERS} drawKey="batch-4" onLanded={onLanded} />)
    advance(lift + 2 * stagger)
    expect(onLanded.mock.calls).toEqual([[0], [1], [2], [0], [1], [2]])
  })

  test('never after the bowl is gone', () => {
    const onLanded = vi.fn()
    const { unmount } = render(<Bowl entries={409} phase="revealing" winners={WINNERS} onLanded={onLanded} />)
    advance(lift)
    unmount()
    advance(10_000)
    expect(onLanded.mock.calls).toEqual([[0]])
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
