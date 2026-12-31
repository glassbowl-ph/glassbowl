import { describe, expect, test } from 'vitest'

import type { Batch, RoundState } from '../api'
import { type RoundsSeen, stageCountOf, stagePoolOf } from './bowlCount'
import type { View } from './view'

const batch = (number: number, winners: number, overrides: Partial<Batch> = {}): Batch => ({
  round: 2,
  batch: number,
  status: 'REVEALED',
  batch_size: winners,
  beacon_round: 1,
  reveal_at: '',
  commitment_hash: '',
  winners: Array.from({ length: winners }, (_, i) => ({ id: `GB-${number}${i}`, label: '' })),
  replacements: [],
  void_reason: null,
  ...overrides,
})

/** Round 2 of the fixture event, before batch 4: 409 entries, 1 earlier winner, 9 winners of
 * its own so far and 1 redrawn no-show, so 398 left in the bowl. */
const ROUND: RoundState = {
  number: 2,
  prize: 'Door prizes',
  winners: 12,
  batch_size: 3,
  alternates: 2,
  prior_winners: 'EXCLUDE',
  live_view: true,
  reveal_mode: 'batch',
  drawn: 9,
  eligible: 398,
  batches: [
    batch(1, 3),
    batch(2, 3, { replacements: [{ entry: { id: 'GB-0017', label: '' }, replaced_by: { id: 'GB-0122', label: '' }, reason: 'no-show' }] }),
    batch(3, 0, { status: 'VOIDED' }),
    batch(3, 3),
  ],
}

const SEEN: RoundsSeen = { rounds: [ROUND], entries: 409, denied: false }
const DENIED: RoundsSeen = { rounds: [], entries: 0, denied: true }

const onStage = { round: 2, batch: 4, poolSize: 398, replaced: 0, drawKey: 'c4' }
const countdown: View = { ...onStage, kind: 'countdown', eyebrow: '', drand: 1, revealAt: 0, held: false, commitment: '' }
const winners = (replaced = 0): View => ({
  ...onStage,
  replaced,
  kind: 'winners',
  eyebrow: '',
  winners: [],
  from: 0,
  lifted: [],
  later: 0,
  replay: '',
  drand: 1,
  redraw: null,
  commitment: '',
  layout: 'few',
})

describe('the bowl count on the projector', () => {
  test('between draws, for the next batch, from the operator’s rounds', () => {
    const between: View = { kind: 'between', eyebrow: '', headline: '', next: { round: 2, batch: 4, winners: 3 } }
    expect(stageCountOf(between, SEEN, 0)).toEqual({ inBowl: 398, winners: 10, redrawn: 1 })
  })

  test('nothing before lock-in without the operator’s rounds: the public views don’t say', () => {
    const between: View = { kind: 'between', eyebrow: '', headline: '', next: { round: 2, batch: 4, winners: 3 } }
    expect(stageCountOf(between, DENIED, 0)).toBeNull()
  })

  test('from lock-in, the batch’s pool and who its round left out before it', () => {
    // A round state already past the batch on screen still counts the batch as it was locked in.
    const later = { ...ROUND, eligible: 395, batches: [...ROUND.batches, batch(4, 3)] }
    expect(stageCountOf(countdown, { ...SEEN, rounds: [later] }, 0)).toEqual({ inBowl: 398, winners: 10, redrawn: 1 })
  })

  test('without the operator’s rounds, the public pool size alone', () => {
    expect(stageCountOf(countdown, DENIED, 0)).toEqual({ inBowl: 398, winners: 0, redrawn: 0 })
    expect(stageCountOf({ ...countdown, poolSize: null }, DENIED, 0)).toBeNull()
  })

  test('each winner that lands leaves the bowl; a redraw in the batch leaves one more out', () => {
    expect(stageCountOf(winners(), SEEN, 0)).toEqual({ inBowl: 398, winners: 10, redrawn: 1 })
    expect(stageCountOf(winners(), SEEN, 3)).toEqual({ inBowl: 395, winners: 13, redrawn: 1 })
    expect(stageCountOf(winners(1), SEEN, 3)).toEqual({ inBowl: 394, winners: 13, redrawn: 2 })
    expect(stageCountOf(winners(), DENIED, 2)).toEqual({ inBowl: 396, winners: 0, redrawn: 0 })
  })

  test('no count once the draw is over', () => {
    expect(stageCountOf({ kind: 'done', winners: 13, rounds: 3 }, SEEN, 0)).toBeNull()
  })

  test('once the draw is over, the bowl holds what the last round left, not every entry', () => {
    const done: View = { kind: 'done', winners: 13, rounds: 2 }
    const first = { ...ROUND, number: 1, eligible: 405 }
    expect(stagePoolOf(done, { ...SEEN, rounds: [first, ROUND] })).toBe(398)
    expect(stagePoolOf(done, DENIED)).toBe(0)
    expect(stagePoolOf(done, { ...SEEN, rounds: [] })).toBe(0)
  })
})
