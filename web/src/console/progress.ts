import type { Batch, RoundState } from '../api'
import { counting } from '../components/draw/rules'
import type { PipState } from '../components/ui/ProgressPips'
import { counted } from '../lib/counts'

/** How many batches a round takes when every batch is full. */
export const batchesIn = (round: { winners: number; batch_size: number }) =>
  Math.ceil(round.winners / round.batch_size)

export const isComplete = (round: RoundState) => round.drawn >= round.winners

/** The round's newest batch, voided or not. */
export const latestBatch = (round: RoundState): Batch | undefined => round.batches.at(-1)

/** The first round still to finish: the one drawing happens in. Rounds are drawn in order. */
export function currentRound(rounds: readonly RoundState[]): RoundState | undefined {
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

/** The sidebar's words for where a round stands: "Batch 2 of 4 · drawn", "3 winners · complete". */
export function progressLabel(progress: RoundProgress): string {
  switch (progress.kind) {
    case 'complete':
      return `${counted(progress.winners, 'winner', 'winners')} · complete`
    case 'drawing':
      return `Batch ${progress.batch} of ${progress.of} · locked in`
    case 'drawn':
      return `Batch ${progress.batch} of ${progress.of} · drawn`
    case 'ready':
      return `Batch 1 of ${progress.of} · ready`
    default:
      return 'Not started'
  }
}

/** A ball per batch the round takes: drawn, locked in, the current round's next (``now``) or still
 * to come. Set-aside batches don't take a place: the batch locked in again does. */
export function pipsOf(round: RoundState, current: RoundState | undefined): PipState[] {
  const batches = counting(round)
  const isCurrent = round.number === current?.number
  return Array.from({ length: batchesIn(round) }, (_, i): PipState => {
    const batch = batches.at(i)
    if (batch) return batch.status === 'COMMITTED' ? 'locked' : 'drawn'
    return isCurrent && i === batches.length ? 'now' : 'next'
  })
}

/** How many of the round's batches were set aside (voided). */
export const setAsideIn = (round: RoundState) => round.batches.filter((batch) => batch.status === 'VOIDED').length

/** How many redraws the batch has left: its sequence is the first ``min(poolSize, batchSize +
 * alternates)`` positions (spec §8), and each redraw takes the next one. ``fallback`` is the
 * round's alternates, for a batch without its commitment. */
export function alternatesLeft(batch: Batch, fallback: number): number {
  const c = batch.commitment
  const positions = c ? Math.min(c.poolSize, c.batchSize + c.alternates) : batch.batch_size + fallback
  return Math.max(0, positions - batch.batch_size - batch.replacements.length)
}

/** "first", "second"…, for "This would be the second void in this event." */
export function ordinalWord(n: number): string {
  const words = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth']
  return words[n - 1] ?? `${n}th`
}
