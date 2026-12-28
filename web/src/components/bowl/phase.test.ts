import { expect, test } from 'vitest'

import { bowlPhaseOf } from './phase'

const revealAt = 1_000_000

test('a locked-in batch shakes until its random number exists, then settles', () => {
  expect(bowlPhaseOf({ status: 'COMMITTED', revealAt, now: revealAt - 1 })).toBe('waiting')
  expect(bowlPhaseOf({ status: 'COMMITTED', revealAt, now: revealAt })).toBe('settling')
  expect(bowlPhaseOf({ status: 'COMMITTED', revealAt, now: revealAt + 5_000 })).toBe('settling')
})

test('a revealed batch lifts its winners, whatever the time', () => {
  expect(bowlPhaseOf({ status: 'REVEALED', revealAt, now: revealAt - 1 })).toBe('revealing')
  expect(bowlPhaseOf({ status: 'REVEALED', revealAt, now: revealAt + 1 })).toBe('revealing')
})

test('no batch, or a voided one, leaves the bowl still', () => {
  expect(bowlPhaseOf({ status: null, revealAt, now: revealAt })).toBe('idle')
  expect(bowlPhaseOf({ status: 'VOIDED', revealAt, now: revealAt - 1 })).toBe('idle')
})
