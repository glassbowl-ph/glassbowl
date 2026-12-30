import { expect, test } from 'vitest'

import { changedSince, stillChecked } from './checked'
import type { Row } from './record'
import type { BatchCheck } from './verify'

const row: Row = {
  index: 0,
  round: 1,
  batch: 1,
  status: 'COMMITTED',
  commitmentHash: 'a'.repeat(64),
  beaconRound: 100,
  batchSize: 3,
  poolSize: null,
  revealed: false,
  winners: [],
  replacements: [],
  voidReason: null,
  lockedInAgain: false,
  tag: null,
}
const check: BatchCheck = { round: 1, batch: 1, state: 'checked', commitmentHash: row.commitmentHash, status: 'COMMITTED', winners: [], redraws: 0 }

test('a row stays checked only while it says what was checked', () => {
  expect(stillChecked(row, check)).toBe(true)
  const revealed: Row = { ...row, status: 'REVEALED', revealed: true, winners: ['GB-0001'] }
  expect(stillChecked(revealed, check)).toBe(false)
  expect(stillChecked(row, { ...check, state: 'unchecked' })).toBe(false)
  expect(stillChecked(row, undefined)).toBe(false)
  expect(changedSince([row], [check])).toBe(false)
  expect(changedSince([revealed], [check])).toBe(true)
  expect(changedSince([row, { ...row, index: 1 }], [check])).toBe(true)
})
