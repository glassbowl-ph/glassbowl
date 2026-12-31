import type { RevealMode, RoundState } from '../api'
import { leftOutOf, nextBatchOf, nextBatchWinners, poolShortfall } from '../components/draw/rules'
import { shortfallWords } from '../components/draw/words'
import { oversizedWords, unstartedOversized } from '../setup/rounds'
import { plural } from './view'

/** What the projector's control bar offers once a batch is fully shown (screens 5.1–5.6 with the
 * same-screen controls): draw the round's next batch, lock in a set-aside batch again, start the
 * next round, or finish. Rounds are drawn in order, so it's always about the first round still
 * short of winners. */
export type NextAction =
  | { kind: 'start' | 'draw' | 'again'; round: RoundState; batch: number }
  | { kind: 'finish' }

/** The step that draws ``round``'s next batch: locking a set-aside batch in again (its newest
 * batch was voided), starting the round, or drawing its next batch. */
export function drawActionOf(round: RoundState): Extract<NextAction, { round: RoundState }> {
  const batch = nextBatchOf(round)
  if (round.batches.at(-1)?.status === 'VOIDED') return { kind: 'again', round, batch }
  return { kind: batch === 1 ? 'start' : 'draw', round, batch }
}

/** ``null`` while nothing can be offered: no rounds yet, or a batch is still counting down. */
export function nextAction(rounds: readonly RoundState[]): NextAction | null {
  if (rounds.length === 0) return null
  if (rounds.some((round) => round.batches.at(-1)?.status === 'COMMITTED')) return null
  const round = rounds.find((r) => r.drawn < r.winners)
  if (!round) return { kind: 'finish' }
  return drawActionOf(round)
}

/** Whether two offers are the same step: the same round and batch, or both finishing. */
export function sameAction(a: NextAction, b: NextAction | null): boolean {
  if (b === null || a.kind !== b.kind) return false
  if (a.kind === 'finish' || b.kind === 'finish') return true
  return a.round.number === b.round.number && a.batch === b.batch
}

const roundName = (round: RoundState) => (round.prize ? `Round ${round.number} · ${round.prize}` : `Round ${round.number}`)

export function actionLabel(action: NextAction): string {
  if (action.kind === 'finish') return 'Finish the draw'
  if (action.kind === 'start') return `Start ${roundName(action.round).replace(/^Round/, 'round')}`
  if (action.kind === 'again') return `Lock in batch ${action.batch} again`
  return `Draw batch ${action.batch}`
}

/** ``blocked``: why the button can't be pressed, or ``null`` when it can. */
export type Confirm = { title: string; lines: string[]; button: string; blocked: string | null }

/** The confirm card: what pressing the button will do, in plain words. ``entries`` is the size of
 * the locked-in list; ``mode`` how the batch will be shown. A round with too few entries left for
 * its next batch (redraws emptied its pool), or not started and too large for its pool, is blocked:
 * the server would refuse the draw. */
export function confirmOf(action: NextAction, mode: RevealMode, entries: number): Confirm {
  if (action.kind === 'finish') {
    return {
      title: 'Finish the draw?',
      lines: ['The projector shows the thank-you screen', 'The public record stays open for checking'],
      button: 'Finish the draw',
      blocked: null,
    }
  }
  const { round, batch } = action
  let title = `Draw batch ${batch} of round ${round.number}?`
  if (action.kind === 'start') title = `${actionLabel(action)}?`
  else if (action.kind === 'again') title = `Lock in batch ${batch} of round ${round.number} again?`
  const count = nextBatchWinners({ batchSize: round.batch_size, winners: round.winners, drawn: round.drawn })
  let shown = ', shown together'
  if (mode === 'one') shown = ', revealed one at a time'
  else if (count > 10) shown = ', shown 10 at a time'
  return {
    title,
    lines: [`${plural(count, 'winner')}${shown}`, poolLine(round, entries), 'Locks in when you press Draw now, then a countdown'],
    button: 'Draw now',
    blocked: blockedReason(round, entries),
  }
}

/** Why ``round``'s next batch can't be drawn, or ``null``: a round not started that can't have all
 * its winners (it needs editing first), or too few entries left for the batch after redraws. */
function blockedReason(round: RoundState, entries: number): string | null {
  const oversized = unstartedOversized(round, entries)
  if (oversized) return oversizedWords(oversized)
  const shortfall = poolShortfall(round)
  return shortfall && shortfallWords(round.number, shortfall)
}

/** Who the batch draws from, by the round's ``eligible`` count (the server's pool rule): the
 * round's winners so far, the no-shows redrawn in it, and earlier rounds' winners when the round
 * leaves them out. */
function poolLine(round: RoundState, entries: number): string {
  const all = entries.toLocaleString('en')
  const left = entries - round.eligible
  if (left <= 0) {
    return round.prior_winners === 'INCLUDE' && round.number > 1
      ? `From all ${all} entries: earlier winners can win again, as set for this round`
      : `From all ${all} entries`
  }
  const { winners, redrawn: noShows, earlierWinners: earlier } = leftOutOf(round, entries)
  const parts = [
    winners > 0 && `this round’s ${plural(winners, 'winner')}`,
    noShows > 0 && `${plural(noShows, 'redrawn no-show')}`,
    earlier > 0 && `${plural(earlier, 'winner')} of earlier rounds`,
  ].filter((part): part is string => typeof part === 'string')
  const who = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? `${left.toLocaleString('en')} ${left === 1 ? 'entry' : 'entries'}`)
  return `From ${round.eligible.toLocaleString('en')} entries: ${who} ${left === 1 ? 'is' : 'are'} left out`
}
