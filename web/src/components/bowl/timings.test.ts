import { expect, test } from 'vitest'

import { DEFAULT_TIMINGS, liftStagger, MAX_LIFT_SPREAD_MS, parseDuration, readTimings } from './timings'

test('durations read in ms or s; anything else is unreadable', () => {
  expect(parseDuration('1150ms')).toBe(1150)
  expect(parseDuration(' 0.45s ')).toBe(450)
  expect(parseDuration('')).toBeNull()
  expect(parseDuration('fast')).toBeNull()
})

test('timings fall back to the defaults when the tokens are missing', () => {
  expect(readTimings(document.createElement('div'))).toEqual(DEFAULT_TIMINGS)
})

test('up to ten winners lift a full stagger apart; a bigger batch lifts within the same spread', () => {
  expect(liftStagger(1, 450)).toBe(450)
  expect(liftStagger(10, 450)).toBe(450)
  expect(liftStagger(100, 450) * 99).toBeCloseTo(MAX_LIFT_SPREAD_MS)
  expect(liftStagger(500, 450)).toBeLessThan(450)
})
