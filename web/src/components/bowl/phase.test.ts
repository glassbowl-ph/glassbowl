import { expect, test } from 'vitest'

import { bowlPhaseOf } from './phase'

test('a locked-in batch shakes until its random number exists, then settles', () => {
  expect(bowlPhaseOf({ status: 'COMMITTED', due: false, live: true })).toBe('waiting')
  expect(bowlPhaseOf({ status: 'COMMITTED', due: true, live: true })).toBe('settling')
  expect(bowlPhaseOf({ status: 'COMMITTED', due: true, live: false })).toBe('settling')
})

test('a revealed batch lifts its winners, whatever the time; one drawn before the screen saw it is placed at once', () => {
  expect(bowlPhaseOf({ status: 'REVEALED', due: false, live: true })).toBe('revealing')
  expect(bowlPhaseOf({ status: 'REVEALED', due: true, live: true })).toBe('revealing')
  expect(bowlPhaseOf({ status: 'REVEALED', due: true, live: false })).toBe('done')
})

test('no batch, or a voided one, leaves the bowl still', () => {
  expect(bowlPhaseOf({ status: null, due: true, live: true })).toBe('idle')
  expect(bowlPhaseOf({ status: 'VOIDED', due: false, live: true })).toBe('idle')
})
