import { shortHash } from '../components/ui/shortHash'
import { formatBeacon } from './record'
import type { Difference } from './verify'

/** The Verify button's words for each finding of the Rust core's verifier (``Problem::to_json`` in
 * ``crates/glassbowl-core/src/verify/problem.rs``; the codes are listed in docs/product/verification.md).
 * The core judges, the page words: the texts are the ones the page has always shown. */

type BatchFields = { round: number; batch: number; beaconRound: number }

/** Each code's data, as the core sends it (``at`` and ``code`` aside). */
type Fields = {
  NOT_A_BUNDLE: { reason: string }
  UNKNOWN_FORMAT: { format: unknown }
  MALFORMED: object
  WRONG_EVENT: { named: string; event: string; raffleId: string }
  EVENT_MISMATCH: { event: string; raffleId: string }
  AUDIT_RECORD_MISSING: { position: number; seq: number }
  AUDIT_LINK_BROKEN: { position: number }
  AUDIT_VALUE_INVALID: { position: number; type: string }
  AUDIT_RECORD_ALTERED: { position: number; type: string; expected: string; actual: string }
  AUDIT_UPTO_MISMATCH: { upto: number; last: number | null }
  ENTRIES_FROZEN_TWICE: object
  ENTRIES_MISSING: object
  ENTRIES_FROZEN_AFTER_DRAW: object
  ENTRIES_NOT_AS_FROZEN: object
  ENTRY_INVALID: { entryId: string }
  ENTRY_ALTERED: { entryId: string; expected: string; actual: string }
  POOL_ROOT_MISMATCH: { expected: string; actual: string }
  DRAW_LOG_LENGTH: { audit: number; draws: number }
  DRAW_LOG_ALTERED: { draw: number; seq: number }
  DRAW_RULES_BROKEN: { seq: number; rule: string }
  REPLAY_FAILED: { message: string }
  BATCH_COUNT_MISMATCH: { published: number; replayed: number }
  COMMITMENT_MISMATCH: BatchFields
  COMMIT_NOT_LOGGED: BatchFields
  COMMITTED_LATE: BatchFields
  BATCH_NUMBER_MISMATCH: BatchFields & { publishedRound: number; publishedBatch: number }
  STATUS_MISMATCH: BatchFields & { published: string; replayed: string }
  WINNERS_MISMATCH: BatchFields & { position: number; published: string[]; replayed: string[] }
  REDRAWS_MISMATCH: BatchFields
  REVEALED_EARLY: BatchFields
  BEACON_COPY_WRONG_ROUND: BatchFields & { copyRound: number }
  BEACON_SIGNATURE_NOT_DRANDS: BatchFields
  BEACON_UNCONFIRMED: BatchFields
  RANDOMNESS_MISMATCH: BatchFields & { used: string; drand: string }
}

export type ProblemCode = keyof Fields

/** A finding as the core's verdict JSON holds it. */
export type Problem = { [C in ProblemCode]: { code: C; at: number | null } & Fields[C] }[ProblemCode]

export const PROBLEM_CODES = [
  'NOT_A_BUNDLE',
  'UNKNOWN_FORMAT',
  'MALFORMED',
  'WRONG_EVENT',
  'EVENT_MISMATCH',
  'AUDIT_RECORD_MISSING',
  'AUDIT_LINK_BROKEN',
  'AUDIT_VALUE_INVALID',
  'AUDIT_RECORD_ALTERED',
  'AUDIT_UPTO_MISMATCH',
  'ENTRIES_FROZEN_TWICE',
  'ENTRIES_MISSING',
  'ENTRIES_FROZEN_AFTER_DRAW',
  'ENTRIES_NOT_AS_FROZEN',
  'ENTRY_INVALID',
  'ENTRY_ALTERED',
  'POOL_ROOT_MISMATCH',
  'DRAW_LOG_LENGTH',
  'DRAW_LOG_ALTERED',
  'DRAW_RULES_BROKEN',
  'REPLAY_FAILED',
  'BATCH_COUNT_MISMATCH',
  'COMMITMENT_MISMATCH',
  'COMMIT_NOT_LOGGED',
  'COMMITTED_LATE',
  'BATCH_NUMBER_MISMATCH',
  'STATUS_MISMATCH',
  'WINNERS_MISMATCH',
  'REDRAWS_MISMATCH',
  'REVEALED_EARLY',
  'BEACON_COPY_WRONG_ROUND',
  'BEACON_SIGNATURE_NOT_DRANDS',
  'BEACON_UNCONFIRMED',
  'RANDOMNESS_MISMATCH',
] as const satisfies readonly ProblemCode[]

export type Words = { text: string; difference: Difference | null }

const DIFFERENT_EVENT = 'This record is for a different event from the one at this address.'

/** One entry per code, so a code the page can't word fails the type check. */
const WORDS: { [C in ProblemCode]: (p: Fields[C]) => string | Words } = {
  NOT_A_BUNDLE: () => 'This isn’t a record this page can read.',
  UNKNOWN_FORMAT: (p) => `This record is in a format this page can’t check (${String(p.format)}).`,
  MALFORMED: () => 'This record is incomplete or malformed: it can’t be checked.',
  WRONG_EVENT: () => DIFFERENT_EVENT,
  // The page always names the event, so this can only follow WRONG_EVENT's checks; same words.
  EVENT_MISMATCH: () => DIFFERENT_EVENT,
  AUDIT_RECORD_MISSING: (p) => `Audit record ${p.position} is missing: the log jumps to record ${p.seq}.`,
  AUDIT_LINK_BROKEN: (p) => `Audit record ${p.position} doesn’t link to the record before it.`,
  AUDIT_VALUE_INVALID: (p) => `Audit record ${p.position} (${p.type}) holds values a record can’t have.`,
  AUDIT_RECORD_ALTERED: (p) => `Audit record ${p.position} (${p.type}) has been changed: its fingerprint doesn’t match what it says.`,
  AUDIT_UPTO_MISMATCH: (p) => `The record says it goes up to audit record ${p.upto}, but it doesn’t.`,
  ENTRIES_FROZEN_TWICE: () => 'The audit log locks in the entry list more than once.',
  ENTRIES_MISSING: () => 'There were draws, but the record has no locked-in entry list.',
  ENTRIES_FROZEN_AFTER_DRAW: () => 'The entry list was locked in after the first draw.',
  ENTRIES_NOT_AS_FROZEN: () => 'The entry list isn’t the one the audit log says was locked in.',
  ENTRY_INVALID: (p) => `Entry ${p.entryId} isn’t a valid entry.`,
  ENTRY_ALTERED: (p) => `Entry ${p.entryId} doesn’t match its fingerprint.`,
  POOL_ROOT_MISMATCH: () =>
    'The entry list doesn’t match the fingerprint locked in before the draws: an entry was changed, added or removed.',
  DRAW_LOG_LENGTH: () => 'The draw log and the audit log don’t list the same draws.',
  DRAW_LOG_ALTERED: (p) => `Draw ${p.draw} in the draw log isn’t the one in audit record ${p.seq}.`,
  DRAW_RULES_BROKEN: (p) => `Audit record ${p.seq} breaks the draw rules (${p.rule}): it couldn’t have happened.`,
  REPLAY_FAILED: (p) => `The draws couldn’t be re-run: ${p.message}`,
  BATCH_COUNT_MISMATCH: (p) => `The record lists ${p.published} batches, but its draw log makes ${p.replayed}.`,
  COMMITMENT_MISMATCH: (p) => `${name(p)}: what was locked in isn’t what re-running the draws gives.`,
  COMMIT_NOT_LOGGED: (p) => `${name(p)}: the audit log locked in something else.`,
  COMMITTED_LATE: (p) => `${name(p)} was locked in after drand’s round ${p.beaconRound} was already out, so its random number was known.`,
  BATCH_NUMBER_MISMATCH: (p) => `${name(p)}: the record lists it as ${name({ round: p.publishedRound, batch: p.publishedBatch })}.`,
  STATUS_MISMATCH: (p) => `${name(p)}: the record says ${status(p.published)}, but re-running the draws says ${status(p.replayed)}.`,
  WINNERS_MISMATCH: (p) => ({
    text: `${name(p)}: the published winners are ${list(p.published)}; re-running the draw gives ${list(p.replayed)}.`,
    difference: winnersDifference(p.position, p.published, p.replayed, p.beaconRound),
  }),
  REDRAWS_MISMATCH: (p) => `${name(p)}: its redraws or void aren’t the ones in the audit log.`,
  REVEALED_EARLY: (p) => `${name(p)} was revealed before drand’s round ${p.beaconRound} came out.`,
  BEACON_COPY_WRONG_ROUND: (p) => `${name(p)}: the record’s copy of drand’s beacon is for another round.`,
  BEACON_SIGNATURE_NOT_DRANDS: (p) => `${name(p)}: the record’s copy of drand’s signature for round ${p.beaconRound} isn’t drand’s.`,
  BEACON_UNCONFIRMED: (p) => `${name(p)}: drand’s round ${p.beaconRound} couldn’t be confirmed, and the record’s copy isn’t signed by drand.`,
  RANDOMNESS_MISMATCH: (p) => ({
    text: `${name(p)}: the random number used isn’t drand’s round ${p.beaconRound}.`,
    difference: {
      label: 'Random number',
      published: shortHash(p.used),
      rerun: shortHash(p.drand),
      note: `drand’s round ${formatBeacon(p.beaconRound)} is a different number, so this batch wasn’t drawn with the random number it was locked in to.`,
    },
  }),
}

/** What the page says for ``problem``, and the side-by-side difference where it shows one. */
export function problemWords(problem: Problem): Words {
  const word = WORDS[problem.code] as (p: Problem) => string | Words
  const said = word(problem)
  return typeof said === 'string' ? { text: said, difference: null } : said
}

/** "Round 2 · Batch 1", and the other phrases shared with the page's own checks. */
export const batchName = (b: { round: number; batch: number }) => `Round ${b.round} · Batch ${b.batch}`
export const list = (ids: readonly string[]) => (ids.length === 0 ? 'none' : ids.join(', '))
export const status = (s: string) => ({ COMMITTED: 'locked in', REVEALED: 'drawn', VOIDED: 'voided' })[s] ?? s
const name = batchName

/** The first winner that differs (``position``, from 1), side by side. */
export function winnersDifference(position: number, published: readonly string[], rerun: readonly string[], beaconRound: number): Difference {
  const k = position - 1
  return {
    label: `${ordinal(position)} winner of the batch`,
    published: published[k] ?? 'none',
    rerun: rerun[k] ?? 'none',
    note: `Same entry list and random number (quicknet #${formatBeacon(beaconRound)}), different result, so the published winners don’t follow from the draw.`,
  }
}

export function ordinal(n: number): string {
  const tens = n % 100
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'
  return `${n}${suffix}`
}
