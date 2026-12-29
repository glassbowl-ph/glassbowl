import type { Batch, RoundState } from '../api'
import type { BowlCountData } from '../components/draw/words'

/** How many batches a round takes when every batch is full. */
export const batchesIn = (round: { winners: number; batch_size: number }) =>
  Math.ceil(round.winners / round.batch_size)

export const isComplete = (round: RoundState) => round.drawn >= round.winners

/** The round's batches that count: not voided. */
export const counting = (round: RoundState) => round.batches.filter((batch) => batch.status !== 'VOIDED')

/** The round's newest batch, voided or not. */
export const latestBatch = (round: RoundState): Batch | undefined => round.batches.at(-1)

/** The first round still to finish: the one drawing happens in. Rounds are drawn in order. */
export function currentRound(rounds: RoundState[]): RoundState | undefined {
  return rounds.find((round) => !isComplete(round))
}

export type RoundProgress =
  | { kind: 'complete'; winners: number }
  | { kind: 'drawing' | 'drawn'; batch: number; of: number }
  | { kind: 'ready'; of: number }
  | { kind: 'waiting' }

/** One line of the sidebar: where each round stands. */
export function progressOf(round: RoundState, current: RoundState | undefined): RoundProgress {
  if (isComplete(round)) return { kind: 'complete', winners: round.winners }
  const of = batchesIn(round)
  const latest = counting(round).at(-1)
  if (latest) return { kind: latest.status === 'COMMITTED' ? 'drawing' : 'drawn', batch: latest.batch, of }
  return round.number === current?.number ? { kind: 'ready', of } : { kind: 'waiting' }
}

/** The entries redrawn before ``id`` in its place, the first winner first. */
export function replacedBefore(batch: Batch, id: string): string[] {
  const by = new Map(batch.replacements.map((r) => [r.replaced_by.id, r.entry.id]))
  const chain: string[] = []
  for (let at = by.get(id); at !== undefined && !chain.includes(at); at = by.get(at)) chain.unshift(at)
  return chain
}

/** How many redraws the batch has left: its sequence is the first ``min(poolSize, batchSize +
 * alternates)`` positions (spec §8), and each redraw takes the next one. ``fallback`` is the
 * round's alternates, for a batch without its commitment. */
export function alternatesLeft(batch: Batch, fallback: number): number {
  const c = batch.commitment
  const positions = c ? Math.min(c.poolSize, c.batchSize + c.alternates) : batch.batch_size + fallback
  return Math.max(0, positions - batch.batch_size - batch.replacements.length)
}

/** "first", "second"…, for "This would be the second void in this event." */
export function ordinal(n: number): string {
  const words = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth']
  return words[n - 1] ?? `${n}th`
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
