import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { BowlAnimator } from './animator'

/** A 2D context that accepts every call, so the animator has a painter and can move. */
const anyContext = (): CanvasRenderingContext2D => {
  const noop = () => fake
  const fake: object = new Proxy(noop, { get: (_, key) => (key === 'canvas' ? document.createElement('canvas') : fake) })
  return fake as CanvasRenderingContext2D
}

const INPUT = { entries: 120, size: 'panel' as const, seed: 7, drawKey: 'batch-1', winners: [] as string[], reducedMotion: false }

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => anyContext() as never)
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('a reveal that ends while the pile settles stops waiting for rest, so the loop can stop', () => {
  const animator = new BowlAnimator(document.createElement('div'), document.createElement('canvas'), () => ({
    targetOf: () => null,
    onLanded: () => {},
  }))
  const waiting = () => (animator as unknown as { awaitingRest: boolean }).awaitingRest
  animator.sync({ ...INPUT, phase: 'waiting' }) // shaking: the pile is not at rest
  animator.sync({ ...INPUT, phase: 'revealing', winners: ['GB-0001'] })
  expect(waiting()).toBe(true)

  animator.sync({ ...INPUT, phase: 'idle', winners: ['GB-0001'] }) // set aside before the lift
  expect(waiting()).toBe(false)
})
