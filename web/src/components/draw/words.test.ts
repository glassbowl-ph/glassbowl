import { expect, test } from 'vitest'

import {
  arrivingLine,
  batchStatusLabel,
  bowlCaption,
  bowlCaptionParts,
  bowlCountLines,
  commitmentLabel,
  drandRound,
  lateNumberCause,
  nextBatchLine,
  numberInLine,
  publicRandomNumber,
  redrawsLabel,
  shortCommitment,
  shortfallWords,
  waitingLine,
} from './words'

test.each([
  [drandRound(24815903), 'drand round #24,815,903'],
  [publicRandomNumber(24815903), 'public random number (drand round #24,815,903)'],
  [bowlCaption(24816120), 'The bowl only shows the winners. They come from public random number #24,816,120.'],
  [waitingLine(24816120), 'Locked in · waiting for public random number #24,816,120'],
  [nextBatchLine({ batch: 4, winners: 3 }), 'Next: Batch 4 · 3 winners · not locked in yet'],
  [nextBatchLine({ batch: 1, winners: 1 }), 'Next: Batch 1 · 1 winner · not locked in yet'],
  [nextBatchLine({ withRound: 2, batch: 3, winners: 3 }), 'Next: Round 2 · batch 3 · 3 winners · not locked in yet'],
  [arrivingLine(24816120), 'Locked in · public random number #24,816,120 arriving now…'],
  [numberInLine(24816120), 'Public random number (drand round #24,816,120) is in'],
  [batchStatusLabel('drawn'), 'Drawn'],
  [batchStatusLabel('locked'), 'Locked in'],
  [batchStatusLabel('aside'), 'Set aside'],
  [batchStatusLabel('next'), 'Not drawn yet'],
  [batchStatusLabel('mismatch'), 'Doesn’t match'],
  [redrawsLabel(1), '1 redraw'],
  [redrawsLabel(2), '2 redraws'],
])('%s', (line, expected) => {
  expect(line).toBe(expected)
})

const COMMITMENT = '4e1a9b2c' + '0'.repeat(52) + 'd7e8c09f'

test('a commitment is named "Locked in" with its first and last four characters', () => {
  expect(commitmentLabel(COMMITMENT)).toBe('Locked in 4e1a…c09f')
})

test('the short commitment is the same cut the label uses', () => {
  expect(shortCommitment(COMMITMENT)).toBe('4e1a…c09f')
  expect(commitmentLabel(COMMITMENT)).toBe(`Locked in ${shortCommitment(COMMITMENT)}`)
})

test.each([
  [{ inBowl: 398, winners: 10, redrawn: 1 }, ['398 in the bowl', '10 winners and 1 redrawn entry left out']],
  [{ inBowl: 395, winners: 13, redrawn: 2 }, ['395 in the bowl', '13 winners and 2 redrawn entries left out']],
  [{ inBowl: 408, winners: 1, redrawn: 0 }, ['408 in the bowl', '1 winner left out']],
  [{ inBowl: 2450, winners: 0, redrawn: 1 }, ['2,450 in the bowl', '1 redrawn entry left out']],
  [{ inBowl: 409, winners: 0, redrawn: 0 }, ['409 in the bowl']],
])('the bowl count for %o', (count, lines) => {
  expect(bowlCountLines(count)).toEqual(lines)
})

test('the caption’s parts set apart where the winners come from', () => {
  expect(bowlCaptionParts(24816120)).toEqual([
    'The bowl only shows the winners. They come from ',
    'public random number #24,816,120',
    '.',
  ])
  expect(bowlCaptionParts(null)[1]).toBe('a public random number drawn after lock-in')
})

test('nothing said before lock-in names a random number', () => {
  const beforeLockIn = [bowlCaption(null), nextBatchLine({ batch: 4, winners: 3 }), batchStatusLabel('next')]
  expect(bowlCaption(null)).toBe(
    'The bowl only shows the winners. They come from a public random number drawn after lock-in.',
  )
  for (const line of beforeLockIn) expect(line).not.toContain('#')
})

test('a late random number is worded by its cause; an organiser’s reason has none', () => {
  expect(lateNumberCause('BeaconUnavailable')).toBe('didn’t arrive in time')
  expect(lateNumberCause('BeaconSignatureInvalid')).toBe('failed its signature check')
  expect(lateNumberCause('Wrong table')).toBeNull()
  expect(lateNumberCause('toString')).toBeNull()
  expect(lateNumberCause(null)).toBeNull()
})

test.each([
  [{ eligible: 4, needs: 5, voidBatch: null }, 'Round 1 has too few entries left to draw: only 4 can win, and the next batch needs 5.'],
  [{ eligible: 0, needs: 1_200, voidBatch: null }, 'Round 1 has too few entries left to draw: none can win, and the next batch needs 1,200.'],
  [
    { eligible: 2, needs: 3, voidBatch: 2 },
    'Round 1 has too few entries left to draw: only 2 can win, and the next batch needs 3. Void batch 2 to put its entries back.',
  ],
])('a round short of entries says so in the server’s words: %o', (shortfall, words) => {
  expect(shortfallWords(1, shortfall)).toBe(words)
})
