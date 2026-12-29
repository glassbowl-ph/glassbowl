import type { RoundState } from '../api'
import type { BowlCountData } from '../components/draw/words'
import { bowlCountOf } from '../console/progress'
import type { OnStage, View } from './view'

/** What the operator's session tells the projector about the rounds; ``denied`` without one. */
export type RoundsSeen = { rounds: readonly RoundState[]; entries: number; denied: boolean }

/**
 * The bowl count under the projector's bowl: "398 in the bowl · 10 winners and 1 redrawn entry
 * left out", in the console's words.
 *
 * - Between draws, for the next batch, from the operator's rounds; nothing without them, since
 *   the public views say nothing about a batch before it's locked in.
 * - From lock-in, for the batch on screen: its pool size from its public commitment, and, with the
 *   operator's rounds, who its round has left out so far. Without them, the pool size alone.
 * - As its winners land (``landed``), each moves from the bowl to the left out, as on the console.
 */
export function stageCountOf(view: View, seen: RoundsSeen, landed: number): BowlCountData | null {
  switch (view.kind) {
    case 'between': {
      const round = view.next && roundOf(seen, view.next.round)
      return round ? bowlCountOf(round, seen.entries) : null
    }
    case 'countdown':
    case 'void':
      return poolOf(view, seen)
    case 'winners': {
      const pool = poolOf(view, seen)
      if (!pool) return null
      const inBowl = Math.max(0, pool.inBowl - landed - view.replaced)
      // Who's left out is said only with the operator's rounds, which know the round so far.
      if (!roundOf(seen, view.round)) return { inBowl, winners: 0, redrawn: 0 }
      return { inBowl, winners: pool.winners + landed, redrawn: pool.redrawn + view.replaced }
    }
    default:
      return null
  }
}

/** Who was in the bowl when the batch on screen was locked in, and who was left out. */
function poolOf(batch: OnStage, seen: RoundsSeen): BowlCountData | null {
  const round = roundOf(seen, batch.round)
  const poolSize = batch.poolSize ?? committedPool(round, batch.batch)
  if (poolSize === null) return null
  if (!round) return { inBowl: poolSize, winners: 0, redrawn: 0 }
  // The round as it stood at lock-in: its batches before this one, and this batch's pool.
  const before = round.batches.filter((b) => b.batch < batch.batch)
  return bowlCountOf({ ...round, eligible: poolSize, batches: before }, seen.entries)
}

function roundOf(seen: RoundsSeen, number: number): RoundState | null {
  if (seen.denied) return null
  return seen.rounds.find((round) => round.number === number) ?? null
}

/** The batch's pool size from the operator's rounds, for a public result without it. */
function committedPool(round: RoundState | null, batch: number): number | null {
  const found = round?.batches.findLast((b) => b.batch === batch && b.status !== 'VOIDED')
  return found?.commitment?.poolSize ?? null
}
