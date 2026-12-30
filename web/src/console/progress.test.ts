import { describe, expect, test } from 'vitest'

import type { Batch, RoundState } from '../api'
import { pipsOf, progressLabel, progressOf } from './progress'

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
