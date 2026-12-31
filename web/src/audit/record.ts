import type { BatchDisplayStatus } from '../components/draw/words'
import { arrivingLine, lateNumberCause, waitingLine } from '../components/draw/words'
import type { PipState } from '../components/ui/ProgressPips'
import { counted, formatCount } from '../lib/counts'
import { formatLongDay } from '../lib/dates'
import { roundTime } from '../public/drand'
import type {
  PrivateDeleted,
  PublicBatchStatus,
  PublicEntry,
  PublicIndex,
  PublicReplacement,
  PublicResult,
  PublicRound,
} from '../public/publicApi'
import type { BatchCheck } from './verify'

/** The public record of an event's draws, as the audit page lists it: every commitment, voided
 * ones included, round by round, worked out from the public index and its results. */

export type Row = {
  /** Its place in the public index: the order commitments were made, the bundle's order too. */
  index: number
  round: number
  batch: number
  status: PublicBatchStatus
  /** The commitment's hash: what was locked in before the random number existed. */
  commitmentHash: string
  /** The drand round it was locked in to. */
  beaconRound: number
  /** How many winners it draws. */
  batchSize: number
  /** How many entries it draws from, when the commitment says. */
  poolSize: number | null
  /** Whether the batch was revealed with that random number. */
  revealed: boolean
  winners: string[]
  replacements: PublicReplacement[]
  voidReason: string | null
  /** A void batch that was locked in again under the same number. */
  lockedInAgain: boolean
  /** "Batch 3 (set aside)" or "Batch 3 (locked in again)" when a batch shares its number with one
   * set aside (``batchLabel``); ``null`` for any other batch. */
  tag: string | null
}

export type RoundRecord = {
  round: PublicRound
  rows: Row[]
  /** Winners that count: those of batches revealed and not voided. */
  drawn: number
  state: 'complete' | 'drawing' | 'waiting'
}

export type Stats = { batches: number; winners: number; redraws: number; voids: number }

export type EventRecord = {
  rounds: RoundRecord[]
  /** Every commitment, in the public index's order (the check's order too). */
  rows: Row[]
  stats: Stats
}

export function recordOf(index: PublicIndex, results: Record<string, PublicResult>): EventRecord {
  const rows: Row[] = []
  for (const [i, entry] of index.batches.entries()) {
    const result = results[entry.result]
    if (!result) continue
    rows.push({
      index: i,
      round: result.round,
      batch: result.batch,
      status: result.status,
      commitmentHash: result.commitmentHash,
      beaconRound: result.commitment.beaconRound,
      batchSize: result.commitment.batchSize,
      poolSize: result.commitment.poolSize ?? null,
      revealed: result.beacon !== null,
      winners: result.winners,
      replacements: result.replacements,
      voidReason: result.voidReason,
      lockedInAgain: false,
      tag: null,
    })
  }
  const marks = asideMarks(rows)
  rows.forEach((row, i) => {
    row.lockedInAgain = marks[i].lockedInAgain
    row.tag = batchLabel(row.batch, marks[i].mark)
  })

  const rounds = index.rounds.map((round): RoundRecord => {
    const mine = rows.filter((row) => row.round === round.round)
    const drawn = winnersOf(mine)
    const state = drawn >= round.winners ? 'complete' : mine.length > 0 ? 'drawing' : 'waiting'
    return { round, rows: mine, drawn, state }
  })

  const stats: Stats = {
    batches: rows.filter((row) => row.revealed).length,
    winners: winnersOf(rows),
    redraws: rows.reduce((sum, row) => sum + row.replacements.length, 0),
    voids: rows.filter((row) => row.status === 'VOIDED').length,
  }
  return { rounds, rows, stats }
}

/** The winners that count among ``rows``: those of batches revealed and not voided. */
const winnersOf = (rows: readonly Row[]) =>
  rows.filter((row) => row.status === 'REVEALED').reduce((sum, row) => sum + row.winners.length, 0)

/** What a batch's number says about it: set aside, locked in again in place of one set aside, or
 * neither. */
export type AsideMark = 'aside' | 'again' | null

/** For each batch in order (the record's rows, or the check's batches): its mark, and, for one set
 * aside, whether a later batch was locked in under its number. One pass. */
export function asideMarks(
  batches: readonly { round: number; batch: number; status: string }[],
): { mark: AsideMark; lockedInAgain: boolean }[] {
  const marks = batches.map((): { mark: AsideMark; lockedInAgain: boolean } => ({ mark: null, lockedInAgain: false }))
  const setAside = new Set<string>() // the numbers with a batch set aside so far
  const lastAside = new Map<string, number>() // the latest batch set aside under each number
  batches.forEach((b, i) => {
    const key = `${b.round}:${b.batch}`
    const earlier = lastAside.get(key)
    if (earlier !== undefined) marks[earlier].lockedInAgain = true
    lastAside.delete(key)
    if (b.status === 'VOIDED') {
      marks[i].mark = 'aside'
      setAside.add(key)
      lastAside.set(key, i)
    } else if (setAside.has(key)) {
      marks[i].mark = 'again'
    }
  })
  return marks
}

/** "Batch 3 (set aside)" and "Batch 3 (locked in again)": a batch set aside and the one locked in
 * in its place share a number, so both say which is which. ``null`` for any other batch. */
export function batchLabel(batch: number, mark: AsideMark): string | null {
  if (mark === 'aside') return `Batch ${batch} (set aside)`
  if (mark === 'again') return `Batch ${batch} (locked in again)`
  return null
}

/** The entries ``id`` stands in for, earliest first: a redraw of a redraw is a chain. */
export function replacedBefore(row: Row, id: string): string[] {
  if (row.replacements.length === 0) return []
  const before = new Map(row.replacements.map((r) => [r.replacedBy, r.entryId]))
  const chain: string[] = []
  for (let earlier = before.get(id); earlier !== undefined && !chain.includes(earlier); earlier = before.get(earlier)) {
    chain.unshift(earlier)
  }
  return chain
}

/** Why nothing more will be drawn on an event whose owner deleted their account. */
export const CLOSED_EVENT = 'the organiser closed this event'

/** The record's line for an early deletion of names and private columns: when, and why. */
export function privateDeletedLine(deleted: PrivateDeleted, timeZone: string | null): string {
  const day = formatLongDay(deleted.at, timeZone)
  const what =
    deleted.reason === 'owner'
      ? 'the organiser deleted names and private columns'
      : 'the organiser closed their account, so names and private columns were deleted'
  return `${day}: ${what}. IDs and fingerprints are unchanged, so every draw still checks.`
}

/** How a round's summary reads: whether it's the event's ``first`` round (all entries could win),
 * whether the event is ``closed`` (no owner, so a round left part drawn never ends), and whether
 * its closure is ``released`` (on the record, so nothing is held back any more). */
export type SummaryContext = { first: boolean; closed: boolean; released: boolean }

/** "5 winners · 1 batch · all entries could win · in progress"; a round left part drawn on a closed
 * event says it stopped, and why, and with live view off on an event closed before closures were
 * logged that its drawn batches stay unpublished (they're published only when the round ends,
 * which it now never will). */
export function roundSummary(record: RoundRecord, { first, closed, released }: SummaryContext): string {
  const { round, state } = record
  const batches = Math.ceil(round.winners / round.batchSize)
  const parts = [
    counted(round.winners, 'winner', 'winners'),
    batches === 1 ? '1 batch' : `${round.batchSize} per batch`,
    first ? 'all entries could win' : round.priorWinners === 'EXCLUDE' ? 'earlier winners left out' : 'earlier winners could win again',
  ]
  if (closed && state === 'drawing') {
    parts.push(publishesAtOnce(round, released) ? `stopped: ${CLOSED_EVENT}` : `stopped: ${CLOSED_EVENT}; drawn batches aren’t published`)
    return parts.join(' · ')
  }
  if (!round.liveView && state !== 'complete') parts.push('winners published when the round ends')
  if (state === 'drawing') parts.push('in progress')
  return parts.join(' · ')
}

/** Whether a round's batches are published as they're drawn: live view on, or the event's closure is
 * on the record (``released``), which ends the wait for every round. */
export const publishesAtOnce = (round: PublicRound, released: boolean) => round.liveView || released

/** The batches a closed event holds back for good: locked in, in a round with live view off that
 * isn't complete. Their results are published only when the round ends, and with no owner it never
 * will, so they're not waiting for anything and aren't shown live. Only for an event closed before
 * closures were logged (not ``released``). */
export function heldForGood(record: EventRecord): ReadonlySet<number> {
  const held = new Set<number>()
  for (const { round, rows, state } of record.rounds) {
    if (round.liveView || state === 'complete') continue
    for (const row of rows) if (row.status === 'COMMITTED') held.add(row.index)
  }
  return held
}

/** Why a batch was set aside, in plain words. The server's own reasons have names; anything else is
 * what the organiser wrote. */
export function voidWords(reason: string | null): { text: string; by: 'glassbowl' | 'owner' } {
  const cause = lateNumberCause(reason)
  if (cause) return { text: `its public random number ${cause}`, by: 'glassbowl' }
  return { text: reason ?? 'no reason given', by: 'owner' }
}

/** A batch locked in but not shown yet, in the words of the line over its countdown: waiting for
 * its public random number, arriving now, or (live view off, unless the event's closure is
 * ``released``) drawn and held until the round ends. */
export function waitingWords(row: Row, round: PublicRound, now: number, released: boolean): string {
  if (now < roundTime(row.beaconRound)) return waitingLine(row.beaconRound)
  return publishesAtOnce(round, released) ? arrivingLine(row.beaconRound) : 'Drawn · shown when the round ends'
}

/** Whether the last check found this batch doesn't follow from the draw. */
export const mismatched = (row: Row, check: BatchCheck | undefined) =>
  check?.state === 'mismatch' && check.commitmentHash === row.commitmentHash

/** A batch's status as the record shows it: "Drawn" (never "Checked", which is only ever the
 * check's own result), "Locked in", "Set aside", or "Doesn’t match" after a check. */
export function displayStatus(row: Row, check: BatchCheck | undefined): BatchDisplayStatus {
  if (mismatched(row, check)) return 'mismatch'
  if (row.status === 'VOIDED') return 'aside'
  if (row.status === 'COMMITTED') return 'locked'
  return 'drawn'
}

const NONE: ReadonlySet<number> = new Set()

/** A round's batches as pips, one per commitment, set-aside ones included. A batch still being
 * drawn live (``drawing``: its indexes) counts as locked in until its last winner lands. */
export const pipsOf = (rows: readonly Row[], checks: readonly BatchCheck[] | null, drawing: ReadonlySet<number> = NONE): PipState[] =>
  rows.map((row) => (drawing.has(row.index) ? 'locked' : displayStatus(row, checks?.[row.index])))

/** The pips' words for the public: "4 batches drawn · 1 set aside · 1 locked in". */
export function pipsLabel(rows: readonly Row[], drawing: ReadonlySet<number> = NONE): string {
  const count = (status: PublicBatchStatus) => rows.filter((row) => row.status === status && !drawing.has(row.index)).length
  const drawn = count('REVEALED')
  const aside = count('VOIDED')
  const locked = count('COMMITTED') + rows.filter((row) => drawing.has(row.index)).length
  return [
    drawn > 0 && `${counted(drawn, 'batch', 'batches')} drawn`,
    aside > 0 && `${aside} set aside`,
    locked > 0 && `${locked} locked in`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** What became of an entry in the draws so far: a win that counts first, then a redraw or a
 * set-aside batch it was drawn in. */
export function standing(id: string, record: EventRecord | null): IdAnswerData {
  const rows = record?.rows ?? []
  const where = (row: Row) => batchPlace(row, record)
  const won = rows.filter((row) => row.status === 'REVEALED' && row.winners.includes(id))
  if (won.length > 0) return { won: true, text: `It won in ${won.map(where).join(' and ')}.`, batch: batchAnchor(won[0]) }
  for (const row of rows) {
    const replaced = row.replacements.find((r) => r.entryId === id)
    if (replaced) return { won: false, text: `It was drawn in ${where(row)}, then redrawn: “${replaced.reason}”.`, batch: batchAnchor(row) }
  }
  const voided = rows.find((row) => row.status === 'VOIDED' && row.winners.includes(id))
  if (voided) {
    return { won: false, text: `It was drawn in ${where(voided)}, which was set aside (${voidWords(voided.voidReason).text}).`, batch: batchAnchor(voided) }
  }
  return { won: false, text: 'It hasn’t been drawn.' }
}

/** "Round 1 · Grand hampers, Batch 1", as audit.html names a batch in an answer; "Round 1 · Batch 1"
 * for a round without a prize name. */
function batchPlace(row: Row, record: EventRecord | null): string {
  const prize = record?.rounds.find((round) => round.round.round === row.round)?.round.prize
  return prize ? `Round ${row.round} · ${prize}, Batch ${row.batch}` : `Round ${row.round} · Batch ${row.batch}`
}

/** "gb 17", "GB-0017" and "gb0017" alike: capitals, spaces, dashes and leading zeros dropped. */
const looseId = (id: string) => id.toUpperCase().replace(/[\s\-_.·–—]/g, '').replace(/\d+/g, (digits) => digits.replace(/^0+(?=\d)/, ''))

/** The entry a typed ID means: the exact ID first, then one that differs only in capitals, spaces,
 * dashes or leading zeros, then (for a bare number) the only ID with that number. */
export function findEntry(list: readonly PublicEntry[], typed: string): PublicEntry | null {
  const exact = typed.trim().toUpperCase()
  const found = list.find((entry) => entry.id.toUpperCase() === exact)
  if (found) return found
  const loose = looseId(typed)
  if (!loose) return null
  const near = list.filter((entry) => looseId(entry.id) === loose)
  if (near.length === 1) return near[0]
  if (!/^\d+$/.test(loose)) return null
  const numbered = list.filter((entry) => looseId(entry.id).replace(/^\D+/, '') === loose)
  return numbered.length === 1 ? numbered[0] : null
}

/** How long after its beacon round a locked-in batch is still expected to be revealed any moment. */
const REVEAL_GRACE_MS = 30_000

/** Whether a locked-in batch is about to be revealed, so the page should ask often. Not one held
 * until its round ends (live view off), nor one locked in and then left: those can wait hours. */
export const isDue = (row: Row, now: number) =>
  row.status === 'COMMITTED' && now < roundTime(row.beaconRound) + REVEAL_GRACE_MS

/** Until when some batch is due (``isDue`` holds for one exactly while the time is before this), or
 * ``null`` when none is locked in: one timer to that moment instead of a ticking clock. */
export function dueUntil(rows: readonly Row[]): number | null {
  let until: number | null = null
  for (const row of rows) {
    if (row.status !== 'COMMITTED') continue
    const end = roundTime(row.beaconRound) + REVEAL_GRACE_MS
    if (until === null || end > until) until = end
  }
  return until
}

/** A row's key for ``isLive``: the same place and commitment. */
const liveKey = (row: Row) => `${row.index}:${row.commitmentHash}`

/** The keys of the rows locked in and waiting, for ``isLive``'s ``seen``. */
export const waitingKeys = (rows: readonly Row[]) => rows.filter((row) => row.status === 'COMMITTED').map(liveKey)

/** Whether a batch is shown live, in place: locked in and waiting, or revealed after this page saw
 * it waiting (``seen``: ``waitingKeys`` so far). A record opened after a batch was drawn shows it
 * as a plain row. */
export const isLive = (row: Row, seen: ReadonlySet<string>) =>
  row.status === 'COMMITTED' || (row.status === 'REVEALED' && seen.has(liveKey(row)))

/** ``8413555`` as "8 413 555", as the check's findings write drand rounds (``words.ts``). */
export const formatBeacon = (round: number) => formatCount(round).replaceAll(',', ' ')

/** The list fingerprint grouped for reading aloud: "9f3c 61d0 a2e8 … 7b14". */
export function groupedHash(hex: string): string {
  const head = hex.slice(0, 12).match(/.{4}/g) ?? []
  return `${head.join(' ')} … ${hex.slice(-4)}`
}

/** Where a batch's row starts, for the "live" link under the title. */
export const batchAnchor = (row: Row) => `batch-${row.index}`

/** What the record says about a typed ID: whether it's in the list, and what became of it, with
 * the batch it was drawn in (its row's anchor) when it was. */
/** ``headline`` leads a win ("GB-0412 won"), so it reads as a win before the details. */
export type IdAnswerData = { won: boolean; text: string; batch?: string; headline?: string }

/** The answer for ``typed`` against the frozen ``list``. Something with no digits at all isn't an
 * ID (every event's IDs are numbered); an ID that isn't there is told what the IDs run from and to. */
export function answerFor(list: readonly PublicEntry[], typed: string, record: EventRecord | null): IdAnswerData {
  const found = findEntry(list, typed)
  if (!found) {
    const shown = typed.trim()
    const first = list[0]?.id
    const last = list.at(-1)?.id
    if (!/\d/.test(shown)) return { won: false, text: `“${shown}” doesn’t look like a ticket ID.${first ? ` IDs look like ${first}.` : ''}` }
    const range = !first || !last ? '' : first === last ? `: the only ID is ${first}` : `: IDs run from ${first} to ${last}`
    return { won: false, text: `There’s no ${shown.toUpperCase()} in the list${range}. Check the ID on your ticket.` }
  }
  const { won, text, batch } = standing(found.id, record)
  const answer = { won, text: `${found.id} is in the list. ${text}`, batch }
  return won ? { ...answer, headline: `${found.id} won` } : answer
}
