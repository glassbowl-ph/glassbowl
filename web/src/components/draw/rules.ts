/** The draw's rules that the console and the projector share: which batches count, who a round has
 * left out, what the bowl holds, and what the next batch draws. */
import type { Batch, RoundState } from '../../api'
import type { BowlCountData, Shortfall } from './words'

/** The round's batches that count: not voided. */
export const counting = (round: RoundState) => round.batches.filter((batch) => batch.status !== 'VOIDED')

/** The number of the round's next batch: a batch set aside is locked in again under its number. */
export const nextBatchOf = (round: RoundState) => counting(round).length + 1

/** How many winners the next batch draws: a full batch, or what the round has left. */
export const nextBatchWinners = ({ batchSize, winners, drawn }: { batchSize: number; winners: number; drawn: number }) =>
  Math.max(0, Math.min(batchSize, winners - drawn))

/** Whether the round's next batch needs more entries than the round has left to draw from (its
 * ``eligible`` count): redraws can empty a pool the setup allowed, and the server then refuses the
 * draw. ``null`` when the batch fits or the round has all its winners. When the latest batch's redraws
 * took entries, voiding it puts them back. */
export function poolShortfall(round: RoundState): Shortfall | null {
  const needs = nextBatchWinners({ batchSize: round.batch_size, winners: round.winners, drawn: round.drawn })
  if (needs === 0 || round.eligible >= needs) return null
  const latest = round.batches.at(-1)
  const redrawn = latest !== undefined && latest.status !== 'VOIDED' && latest.replacements.length > 0
  return { eligible: round.eligible, needs, voidBatch: redrawn ? latest.batch : null }
}

/** Why the server sets a batch aside when its public random number never came or didn't check out
 * (see docs/product/draws.md), in the projector's words. */
export const LATE_NUMBER_REASONS: Readonly<Record<string, string>> = {
  BeaconUnavailable: 'The random number didn’t arrive in time.',
  BeaconSignatureInvalid: 'The random number didn’t check out.',
}

/** Whether a void's reason is the server's, for a late random number. */
export const isLateNumber = (reason: string | null) => reason !== null && Object.hasOwn(LATE_NUMBER_REASONS, reason)

/** For each winner of the batch as it stands, the entries redrawn before it in its place, the
 * first winner first; winners never redrawn have none. */
export function replacementChains(batch: Batch): ReadonlyMap<string, string[]> {
  const by = new Map(batch.replacements.map((r) => [r.replaced_by.id, r.entry.id]))
  const chains = new Map<string, string[]>()
  for (const winner of batch.winners) {
    const chain: string[] = []
    for (let at = by.get(winner.id); at !== undefined && !chain.includes(at); at = by.get(at)) chain.unshift(at)
    if (chain.length > 0) chains.set(winner.id, chain)
  }
  return chains
}

/** Who the round's next batch can't draw, by the server's pool rule: its winners so far, the
 * no-shows redrawn in it, and, when the round leaves them out, earlier rounds' winners. */
export type LeftOut = { winners: number; redrawn: number; earlierWinners: number }

/** What the round's ``eligible`` count leaves out of its ``entries``, split by why. */
export function leftOutOf(round: RoundState, entries: number): LeftOut {
  const left = entries - round.eligible
  if (left <= 0) return { winners: 0, redrawn: 0, earlierWinners: 0 }
  const batches = counting(round)
  const winners = batches.reduce((sum, batch) => sum + batch.winners.length, 0)
  const redrawn = batches.reduce((sum, batch) => sum + batch.replacements.length, 0)
  const earlierWinners = round.number > 1 && round.prior_winners === 'EXCLUDE' ? Math.max(0, left - winners - redrawn) : 0
  return { winners, redrawn, earlierWinners }
}

/** The bowl count for the round's next batch: "398 in the bowl · 10 winners and 1 redrawn entry
 * left out". Earlier rounds' winners count as winners left out. */
export function bowlCountOf(round: RoundState, entries: number): BowlCountData {
  const { winners, redrawn, earlierWinners } = leftOutOf(round, entries)
  return { inBowl: round.eligible, winners: winners + earlierWinners, redrawn }
}

/** How many entries ``batch`` draws from: its commitment's pool size, or, for a batch without it,
 * the round's count put back together (the newest batch's winners and redrawn entries left it). A
 * voided batch's entries are back in the bowl: the round's count. */
export function batchPool(round: RoundState, batch: Batch | undefined): number {
  if (!batch || batch.status === 'VOIDED') return round.eligible
  if (batch.commitment) return batch.commitment.poolSize
  const out = batch.status === 'REVEALED' && round.batches.at(-1) === batch ? batch.winners.length + batch.replacements.length : 0
  return round.eligible + out
}

/** Who was in the bowl when the round's batch ``batch`` was locked in with ``pool`` entries, and
 * who the round had left out by then. */
export function countAtLockIn(round: RoundState, batch: number, pool: number, entries: number): BowlCountData {
  const before = round.batches.filter((b) => b.batch < batch)
  return bowlCountOf({ ...round, eligible: pool, batches: before }, entries)
}

/**
 * The bowl count while a batch is drawn, the same on the console and the projector: from who was in
 * the bowl at lock-in, each winner moves out as its ball lands (``landed``), and each entry redrawn
 * moves out at once (its replacement then lands like any winner).
 */
export function drawingCount(atLockIn: BowlCountData, landed: number, redrawn: number): BowlCountData {
  return {
    inBowl: Math.max(0, atLockIn.inBowl - landed - redrawn),
    winners: atLockIn.winners + landed,
    redrawn: atLockIn.redrawn + redrawn,
  }
}

/** The console's bowl count for the round's newest ``batch``, ``landed`` of its winners in place:
 * between draws (or after a void) the round's next batch's; from lock-in the batch's, moving one
 * landing at a time. */
export function bowlCountFor(round: RoundState, entries: number, batch: Batch | undefined, landed: number): BowlCountData {
  if (!batch || batch.status === 'VOIDED') return bowlCountOf(round, entries)
  const atLockIn = countAtLockIn(round, batch.batch, batchPool(round, batch), entries)
  return batch.status === 'REVEALED' ? drawingCount(atLockIn, landed, batch.replacements.length) : atLockIn
}
