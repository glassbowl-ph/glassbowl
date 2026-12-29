import type { RoundState } from '../api'
import { nextBatchOf } from '../components/draw/rules'
import { batchesIn, progressOf } from '../console/progress'

/** What the console does next, given the current round (see ``currentRound``), for the event page's overview: "Round 2 · Door prizes, batch 4 of
 * 4.", or ``null`` once every round is drawn. A batch locked in and waiting for its number is
 * said as such, since nothing is to do until it's drawn. */
export function nextInConsole(round: RoundState | undefined): string | null {
  if (!round) return null
  const of = batchesIn(round)
  const progress = progressOf(round, round)
  const where = `Round ${round.number} · ${round.prize}`
  if (progress.kind === 'drawing') return `${where}, batch ${progress.batch} of ${of} is locked in.`
  return `${where}, batch ${Math.min(nextBatchOf(round), of)} of ${of}.`
}
