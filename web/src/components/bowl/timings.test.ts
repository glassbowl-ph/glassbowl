import { expect, test } from 'vitest'

import { DEFAULT_TIMINGS, parseDuration, readTimings } from './timings'

test('durations read in ms or s; anything else is unreadable', () => {
  expect(parseDuration('1150ms')).toBe(1150)
  expect(parseDuration(' 0.45s ')).toBe(450)
  expect(parseDuration('')).toBeNull()
  expect(parseDuration('fast')).toBeNull()
})

test('timings fall back to the defaults when the tokens are missing', () => {
  expect(readTimings(document.createElement('div'))).toEqual(DEFAULT_TIMINGS)
})
