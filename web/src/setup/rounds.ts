import type { RoundFields } from '../api'

/** The most winners, batch size or alternates a round takes (the server's ``MAX_ENTRIES``). */
export const MAX_COUNT = 20_000

/** A round's numbers as typed: text, so a cleared box doesn't become 0. */
export type RoundNumbers = { winners: string; batch_size: string; alternates: string }

const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : null)
const MAX_TEXT = MAX_COUNT.toLocaleString('en-US')

/** What's wrong with each number, in the server's words (``api/rounds.py``), so the form can
 * say so before sending. An empty Alternates means as many as per batch. */
export function numberErrors(typed: RoundNumbers): Partial<Record<keyof RoundNumbers, string>> {
  const errors: Partial<Record<keyof RoundNumbers, string>> = {}
  const winners = whole(typed.winners)
  const batch = whole(typed.batch_size)
  if (winners === null || winners < 1) errors.winners = 'Winners must be a whole number, at least 1.'
  else if (winners > MAX_COUNT) errors.winners = `Winners can be at most ${MAX_TEXT}.`
  if (batch === null || batch < 1) errors.batch_size = 'Per batch must be a whole number, at least 1.'
  else if (batch > MAX_COUNT) errors.batch_size = `Per batch can be at most ${MAX_TEXT}.`
  else if (winners !== null && batch > winners) errors.batch_size = 'Per batch can’t be more than the winners.'
  if (typed.alternates.trim() !== '') {
    const alternates = whole(typed.alternates)
    if (alternates === null) errors.alternates = 'Alternates must be a whole number, 0 or more.'
    else if (alternates > MAX_COUNT) errors.alternates = `Alternates can be at most ${MAX_TEXT}.`
  }
  return errors
}

/** "10 winners · batches of 5 · 2 alternates per batch · whole batch on screen" */
export function roundSummary(round: RoundFields & { alternates: number | null; number?: number }): string {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const parts = [
    plural(round.winners, 'winner', 'winners'),
    round.batch_size >= round.winners ? 'one batch' : `batches of ${round.batch_size}`,
    `${plural(round.alternates ?? round.batch_size, 'alternate', 'alternates')} per batch`,
    round.reveal_mode === 'one' ? 'one at a time on screen' : 'whole batch on screen',
  ]
  // Round 1 has no earlier winners, so the setting means nothing there.
  if (round.prior_winners === 'INCLUDE' && round.number !== 1) parts.push('earlier winners can win again')
  if (!round.live_view) parts.push('results held until the round is drawn')
  return parts.join(' · ')
}
