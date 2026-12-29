import { describe, expect, test } from 'vitest'

import type { Batch, RoundState, Winner } from '../api'
import { bowlCountOf, leftOutOf, pipsOf, progressLabel, progressOf } from './progress'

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

describe('pipsOf', () => {
  test('a ball per batch: drawn, the current round\'s next, then the rest to come', () => {
    const current = round({ winners: 30, batches: [batch()] })
    expect(pipsOf(current, current)).toEqual(['drawn', 'now', 'next'])
  })

  test('a batch locked in and waiting pulses as locked; a set-aside batch takes no place', () => {
    const current = round({ winners: 30, batches: [batch(), batch({ batch: 2, status: 'VOIDED' }), batch({ batch: 2, status: 'COMMITTED' })] })
    expect(pipsOf(current, current)).toEqual(['drawn', 'locked', 'now'])
  })

  test('a later round has no next ball yet', () => {
    expect(pipsOf(round({ number: 2 }), round())).toEqual(['next', 'next'])
  })
})

describe('progressLabel', () => {
  test.each([
    [round({ drawn: 20 }), '20 winners · complete'],
    [round({ batches: [batch({ status: 'COMMITTED' })] }), 'Batch 1 of 2 · locked in'],
    [round({ batches: [batch()] }), 'Batch 1 of 2 · drawn'],
    [round(), 'Batch 1 of 2 · ready'],
  ])('says where the round stands', (state, label) => {
    expect(progressLabel(progressOf(state, round()))).toBe(label)
  })

  test('a round after the current one has not started', () => {
    expect(progressLabel(progressOf(round({ number: 2 }), round()))).toBe('Not started')
  })
})
