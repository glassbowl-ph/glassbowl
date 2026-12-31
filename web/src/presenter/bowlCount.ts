import type { RoundState } from '../api'
import { bowlCountOf, countAtLockIn, drawingCount } from '../components/draw/rules'
import type { BowlCountData } from '../components/draw/words'
import type { OnStage, View } from './view'

/** What the operator's session tells the projector about the rounds; ``denied`` without one. */
export type RoundsSeen = { rounds: readonly RoundState[]; entries: number; denied: boolean }

/** How many entries the bowl holds for what's on screen: the next batch's pool between draws (from
 * the operator's rounds), the batch's from lock-in, and on the thank-you screen what the last
 * round left (none without the operator's rounds), so the bowl isn't full again once it's all
 * drawn; ``null`` when nobody has said. */
export function stagePoolOf(view: View, seen: RoundsSeen): number | null {
  switch (view.kind) {
    case 'between': {
      const round = view.next && roundOf(seen, view.next.round)
      return round ? round.eligible : null
    }
    case 'countdown':
    case 'winners':
    case 'void':
      return view.poolSize ?? committedPool(roundOf(seen, view.round), view.batch)
    case 'done':
      return seen.denied ? 0 : (seen.rounds.at(-1)?.eligible ?? 0)
    default:
      return null
  }
}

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
      return atLockInOf(view, seen)
    case 'winners': {
      const atLockIn = atLockInOf(view, seen)
      if (!atLockIn) return null
      const count = drawingCount(atLockIn, landed, view.replaced)
      // Who's left out is said only with the operator's rounds, which know the round so far.
      return roundOf(seen, view.round) ? count : { inBowl: count.inBowl, winners: 0, redrawn: 0 }
    }
    default:
      return null
  }
}

/** Who was in the bowl when the batch on screen was locked in, and who was left out. */
function atLockInOf(batch: OnStage, seen: RoundsSeen): BowlCountData | null {
  const round = roundOf(seen, batch.round)
  const pool = batch.poolSize ?? committedPool(round, batch.batch)
  if (pool === null) return null
  return round ? countAtLockIn(round, batch.batch, pool, seen.entries) : { inBowl: pool, winners: 0, redrawn: 0 }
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
