import { expect, test } from 'vitest'

import verificationDoc from '../../../docs/product/verification.md?raw'
import { formatBeacon } from './record'
import { PROBLEM_CODES, type Problem, problemWords } from './words'

/** Every code the core can send, worded as the page has always worded it, including the codes no
 * shared bundle case reaches. */

const batch = { at: 1, round: 2, batch: 1, beaconRound: 34874715 }

const cases: [Problem, string][] = [
  [{ code: 'NOT_A_BUNDLE', at: null, reason: 'not JSON' }, 'This isn’t a record this page can read.'],
  [{ code: 'UNKNOWN_FORMAT', at: null, format: 'something-else/v9' }, 'This record is in a format this page can’t check (something-else/v9).'],
  [{ code: 'MALFORMED', at: null }, 'This record is incomplete or malformed: it can’t be checked.'],
  [{ code: 'WRONG_EVENT', at: null, named: 'a', event: 'b', raffleId: 'b' }, 'This record is for a different event from the one at this address.'],
  [{ code: 'EVENT_MISMATCH', at: null, event: 'a', raffleId: 'b' }, 'This record is for a different event from the one at this address.'],
  [{ code: 'AUDIT_RECORD_MISSING', at: null, position: 4, seq: 6 }, 'Audit record 4 is missing: the log jumps to record 6.'],
  [{ code: 'AUDIT_LINK_BROKEN', at: null, position: 4 }, 'Audit record 4 doesn’t link to the record before it.'],
  [{ code: 'AUDIT_VALUE_INVALID', at: null, position: 4, type: 'draw.commit' }, 'Audit record 4 (draw.commit) holds values a record can’t have.'],
  [
    { code: 'AUDIT_RECORD_ALTERED', at: null, position: 12, type: 'draw.redraw', expected: 'aa', actual: 'bb' },
    'Audit record 12 (draw.redraw) has been changed: its fingerprint doesn’t match what it says.',
  ],
  [{ code: 'AUDIT_UPTO_MISMATCH', at: null, upto: 17, last: 16 }, 'The record says it goes up to audit record 17, but it doesn’t.'],
  [{ code: 'ENTRIES_FROZEN_TWICE', at: null }, 'The audit log locks in the entry list more than once.'],
  [{ code: 'ENTRIES_MISSING', at: null }, 'There were draws, but the record has no locked-in entry list.'],
  [{ code: 'ENTRIES_FROZEN_AFTER_DRAW', at: null }, 'The entry list was locked in after the first draw.'],
  [{ code: 'ENTRIES_NOT_AS_FROZEN', at: null }, 'The entry list isn’t the one the audit log says was locked in.'],
  [{ code: 'ENTRY_INVALID', at: null, entryId: 'E-0005' }, 'Entry E-0005 isn’t a valid entry.'],
  [{ code: 'ENTRY_ALTERED', at: null, entryId: 'E-0005', expected: 'aa', actual: 'bb' }, 'Entry E-0005 doesn’t match its fingerprint.'],
  [
    { code: 'POOL_ROOT_MISMATCH', at: null, expected: 'aa', actual: 'bb' },
    'The entry list doesn’t match the fingerprint locked in before the draws: an entry was changed, added or removed.',
  ],
  [{ code: 'DRAW_LOG_LENGTH', at: null, audit: 4, draws: 3 }, 'The draw log and the audit log don’t list the same draws.'],
  [{ code: 'DRAW_LOG_ALTERED', at: null, draw: 1, seq: 8 }, 'Draw 1 in the draw log isn’t the one in audit record 8.'],
  [{ code: 'DRAW_RULES_BROKEN', at: null, seq: 8, rule: 'INVALID_EVENT' }, 'Audit record 8 breaks the draw rules (INVALID_EVENT): it couldn’t have happened.'],
  [{ code: 'REPLAY_FAILED', at: null, message: 'entry IDs must be unique' }, 'The draws couldn’t be re-run: entry IDs must be unique'],
  [{ code: 'BATCH_COUNT_MISMATCH', at: null, published: 5, replayed: 4 }, 'The record lists 5 batches, but its draw log makes 4.'],
  [{ code: 'COMMITMENT_MISMATCH', ...batch }, 'Round 2 · Batch 1: what was locked in isn’t what re-running the draws gives.'],
  [{ code: 'COMMIT_NOT_LOGGED', ...batch }, 'Round 2 · Batch 1: the audit log locked in something else.'],
  [{ code: 'COMMITTED_LATE', ...batch }, 'Round 2 · Batch 1 was locked in after drand’s round 34874715 was already out, so its random number was known.'],
  [{ code: 'BATCH_NUMBER_MISMATCH', ...batch, publishedRound: 999, publishedBatch: 1 }, 'Round 2 · Batch 1: the record lists it as Round 999 · Batch 1.'],
  [
    { code: 'STATUS_MISMATCH', ...batch, published: 'REVEALED', replayed: 'VOIDED' },
    'Round 2 · Batch 1: the record says drawn, but re-running the draws says voided.',
  ],
  [{ code: 'REDRAWS_MISMATCH', ...batch }, 'Round 2 · Batch 1: its redraws or void aren’t the ones in the audit log.'],
  [{ code: 'REVEALED_EARLY', ...batch }, 'Round 2 · Batch 1 was revealed before drand’s round 34874715 came out.'],
  [{ code: 'BEACON_COPY_WRONG_ROUND', ...batch, copyRound: 1 }, 'Round 2 · Batch 1: the record’s copy of drand’s beacon is for another round.'],
  [{ code: 'BEACON_SIGNATURE_NOT_DRANDS', ...batch }, 'Round 2 · Batch 1: the record’s copy of drand’s signature for round 34874715 isn’t drand’s.'],
  [
    { code: 'BEACON_UNCONFIRMED', ...batch },
    'Round 2 · Batch 1: drand’s round 34874715 couldn’t be confirmed, and the record’s copy isn’t signed by drand.',
  ],
]

test.each(cases.map(([p, text]) => [p.code, p, text] as const))('%s', (_, problem, text) => {
  expect(problemWords(problem)).toEqual({ text, difference: null })
})

test('a winner that differs is shown side by side', () => {
  const words = problemWords({ code: 'WINNERS_MISMATCH', ...batch, position: 2, published: ['E-1', 'E-2'], replayed: ['E-1', 'E-9', 'E-3'] })
  expect(words).toEqual({
    text: 'Round 2 · Batch 1: the published winners are E-1, E-2; re-running the draw gives E-1, E-9, E-3.',
    difference: {
      label: '2nd winner of the batch',
      published: 'E-2',
      rerun: 'E-9',
      note: `Same entry list and random number (quicknet #${formatBeacon(34874715)}), different result, so the published winners don’t follow from the draw.`,
    },
  })
})

test('a random number that differs is shown side by side', () => {
  const words = problemWords({ code: 'RANDOMNESS_MISMATCH', ...batch, used: 'ab'.repeat(32), drand: 'cd'.repeat(32) })
  expect(words.text).toBe('Round 2 · Batch 1: the random number used isn’t drand’s round 34874715.')
  expect(words.difference).toMatchObject({ label: 'Random number', published: 'abababab…abab', rerun: 'cdcdcdcd…cdcd' })
  expect(words.difference?.note).toBe(
    `drand’s round ${formatBeacon(34874715)} is a different number, so this batch wasn’t drawn with the random number it was locked in to.`,
  )
})

test('every code is worded, and they are the codes docs/product/verification.md lists', () => {
  const tested = new Set([...cases.map(([p]) => p.code), 'WINNERS_MISMATCH', 'RANDOMNESS_MISMATCH'])
  expect([...tested].sort()).toEqual([...PROBLEM_CODES].sort())
  const documented = [...verificationDoc.matchAll(/^\| `([A-Z_]+)` \|/gm)].map((m) => m[1])
  expect(documented.sort()).toEqual([...PROBLEM_CODES].sort())
})
