import { describe, expect, test } from 'vitest'

import type { Batch, RoundState, Winner } from '../../api'
import {
  batchPool,
  bowlCountFor,
  bowlCountOf,
  countAtLockIn,
  drawingCount,
  isLateNumber,
  leftOutOf,
  nextBatchOf,
  nextBatchWinners,
  poolShortfall,
  replacementChains,
} from './rules'

const entry = (n: number): Winner => ({ id: `GB-${String(n).padStart(4, '0')}`, label: `Entry ${n}` })

const batch = (overrides: Partial<Batch> = {}): Batch => ({
  round: 1,
  batch: 1,
  status: 'REVEALED',
  batch_size: 10,
  beacon_round: 12483281,
  reveal_at: '2027-04-01T10:00:00Z',
  commitment_hash: 'cd'.repeat(32),
  winners: [],
  replacements: [],
  void_reason: null,
  ...overrides,
})

const round = (overrides: Partial<RoundState> = {}): RoundState => ({
  number: 1,
  prize: 'Door prizes',
  winners: 20,
  batch_size: 10,
  alternates: 3,
  prior_winners: 'EXCLUDE',
  live_view: true,
  reveal_mode: 'batch',
  drawn: 0,
  eligible: 409,
  batches: [],
  ...overrides,
})

describe('bowlCountOf', () => {
  test('before any batch, the whole list is in the bowl and nobody is left out', () => {
    expect(bowlCountOf(round(), 409)).toEqual({ inBowl: 409, winners: 0, redrawn: 0 })
  })

  test("leaves out the round's winners and the no-shows redrawn in it", () => {
    const winners = Array.from({ length: 10 }, (_, i) => entry(i + 1))
    const drawn = batch({
      winners,
      replacements: [{ entry: entry(99), replaced_by: entry(10), reason: 'No-show' }],
    })

    expect(bowlCountOf(round({ eligible: 398, drawn: 10, batches: [drawn] }), 409)).toEqual({ inBowl: 398, winners: 10, redrawn: 1 })
  })

  test("a set-aside batch's winners stay in the bowl", () => {
    const aside = batch({ status: 'VOIDED', winners: [entry(1), entry(2)] })

    expect(bowlCountOf(round({ batches: [aside] }), 409)).toEqual({ inBowl: 409, winners: 0, redrawn: 0 })
  })

  test("counts earlier rounds' winners as winners left out when the round excludes them", () => {
    const second = round({ number: 2, eligible: 389 })

    expect(leftOutOf(second, 409)).toEqual({ winners: 0, redrawn: 0, earlierWinners: 20 })
    expect(bowlCountOf(second, 409)).toEqual({ inBowl: 389, winners: 20, redrawn: 0 })
  })

  test("leaves out no earlier winners when the round lets them win again", () => {
    expect(bowlCountOf(round({ number: 2, prior_winners: 'INCLUDE' }), 409)).toEqual({ inBowl: 409, winners: 0, redrawn: 0 })
  })
})

describe('the count while a batch is drawn', () => {
  const winners = [entry(1), entry(2), entry(3)]
  const first = batch({ batch: 1, winners: [entry(10)] })
  const drawn = batch({ batch: 2, winners, commitment: { poolSize: 408, batchSize: 3, alternates: 3 } })
  const after = round({ winners: 4, batch_size: 3, eligible: 405, drawn: 4, batches: [first, drawn] })

  test('starts from who was in the bowl at lock-in, and who the round had left out by then', () => {
    expect(countAtLockIn(after, 2, 408, 409)).toEqual({ inBowl: 408, winners: 1, redrawn: 0 })
  })

  test('each winner moves out of the bowl as it lands, each redrawn entry at once', () => {
    const atLockIn = { inBowl: 408, winners: 1, redrawn: 0 }
    expect(drawingCount(atLockIn, 0, 0)).toEqual(atLockIn)
    expect(drawingCount(atLockIn, 2, 0)).toEqual({ inBowl: 406, winners: 3, redrawn: 0 })
    expect(drawingCount(atLockIn, 2, 1)).toEqual({ inBowl: 405, winners: 3, redrawn: 1 })
  })

  test('on the console: the next batch between draws, then the newest batch, one landing at a time', () => {
    expect(bowlCountFor(round(), 409, undefined, 0)).toEqual({ inBowl: 409, winners: 0, redrawn: 0 })
    expect(bowlCountFor(after, 409, drawn, 1)).toEqual({ inBowl: 407, winners: 2, redrawn: 0 })
    expect(bowlCountFor(after, 409, drawn, 3)).toEqual(bowlCountOf(after, 409))
    const aside = batch({ batch: 2, status: 'VOIDED', winners })
    const voided = round({ eligible: 408, drawn: 1, batches: [first, aside] })
    expect(bowlCountFor(voided, 409, aside, 0)).toEqual(bowlCountOf(voided, 409))
  })

  test("a batch's pool: its commitment's, or the round's count put back together without it", () => {
    expect(batchPool(after, drawn)).toBe(408)
    const bare = batch({ batch: 2, winners, replacements: [{ entry: entry(4), replaced_by: entry(3), reason: 'No-show' }] })
    expect(batchPool(round({ eligible: 404, batches: [first, bare] }), bare)).toBe(408)
    expect(batchPool(round({ eligible: 409 }), undefined)).toBe(409)
  })
})

describe('the next batch', () => {
  test('takes the next number after the batches that count; a set-aside batch is drawn again under its number', () => {
    expect(nextBatchOf(round())).toBe(1)
    expect(nextBatchOf(round({ batches: [batch(), batch({ batch: 2, status: 'VOIDED' })] }))).toBe(2)
  })

  test('draws a full batch, or what the round has left', () => {
    expect(nextBatchWinners({ batchSize: 10, winners: 24, drawn: 10 })).toBe(10)
    expect(nextBatchWinners({ batchSize: 10, winners: 24, drawn: 20 })).toBe(4)
    expect(nextBatchWinners({ batchSize: 10, winners: 24, drawn: 24 })).toBe(0)
  })
})

describe('poolShortfall', () => {
  test('is null while the round has entries enough for its next batch', () => {
    expect(poolShortfall(round({ eligible: 10 }))).toBeNull()
  })

  test('is null once the round has all its winners', () => {
    expect(poolShortfall(round({ winners: 20, drawn: 20, eligible: 0 }))).toBeNull()
  })

  test('says how many can win and how many the next batch needs', () => {
    expect(poolShortfall(round({ eligible: 4 }))).toEqual({ eligible: 4, needs: 10, voidBatch: null })
  })

  test('names the latest batch when its redraws took entries, as voiding it puts them back', () => {
    const redrawn = batch({ batch: 2, winners: [entry(3)], replacements: [{ entry: entry(1), replaced_by: entry(3), reason: 'No-show' }] })
    expect(poolShortfall(round({ drawn: 10, eligible: 4, batches: [batch(), redrawn] }))?.voidBatch).toBe(2)
    expect(poolShortfall(round({ drawn: 10, eligible: 4, batches: [redrawn, batch({ batch: 2 })] }))?.voidBatch).toBeNull()
  })

  test('counts the next batch capped at the winners the round has left', () => {
    expect(poolShortfall(round({ drawn: 16, eligible: 4 }))).toBeNull()
    expect(poolShortfall(round({ drawn: 16, eligible: 3 }))).toEqual({ eligible: 3, needs: 4, voidBatch: null })
  })
})

test('the late random number reasons are the server’s codes, and only those', () => {
  expect(isLateNumber('BeaconUnavailable')).toBe(true)
  expect(isLateNumber('BeaconSignatureInvalid')).toBe(true)
  expect(isLateNumber('Wrong table')).toBe(false)
  expect(isLateNumber('toString')).toBe(false)
  expect(isLateNumber(null)).toBe(false)
})

test('a redraw of a redraw: the whole chain before each winner, first winner first', () => {
  const chained = batch({
    winners: [entry(1), entry(7)],
    replacements: [
      { entry: entry(2), replaced_by: entry(5), reason: 'No-show' },
      { entry: entry(5), replaced_by: entry(7), reason: 'No-show' },
    ],
  })
  const chains = replacementChains(chained)
  expect(chains.get(entry(7).id)).toEqual([entry(2).id, entry(5).id])
  expect(chains.has(entry(1).id)).toBe(false)
  expect([...chains.keys()]).toEqual([entry(7).id])
})
