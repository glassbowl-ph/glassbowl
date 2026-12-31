import type { Round, RoundFields, RoundState } from '../api'
import { counted } from '../lib/counts'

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
    if (alternates === null) errors.alternates = 'Reserves must be a whole number, 0 or more.'
    else if (alternates > MAX_COUNT) errors.alternates = `Reserves can be at most ${MAX_TEXT}.`
  }
  return errors
}

/** "10 winners · batches of 5 · 2 reserves per batch · whole batch on screen" */
export function roundSummary(round: RoundFields & { alternates: number | null; number?: number }): string {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const parts = [
    plural(round.winners, 'winner', 'winners'),
    round.batch_size >= round.winners ? 'one batch' : `batches of ${round.batch_size}`,
    `${plural(round.alternates ?? round.batch_size, 'reserve', 'reserves')} per batch`,
    round.reveal_mode === 'one' ? 'one at a time on screen' : 'whole batch on screen',
  ]
  // Round 1 has no earlier winners, so the setting means nothing there.
  if (round.prior_winners === 'INCLUDE' && round.number !== 1) parts.push('earlier winners can win again')
  if (!round.live_view) parts.push('results held until the round is drawn')
  return parts.join(' · ')
}

/** A round asking for more winners than its pool can hold: ``maximum`` is the most it can have, and
 * ``earlierWinners`` the earlier rounds' winners its pool leaves out (0 when none are). ``prize``
 * names it beside its number. */
export type Oversized = { number: number; prize: string; winners: number; maximum: number; earlierWinners: number }

/** The rounds whose winners don't fit a list of ``entries``, by the rule the server locks in with:
 * keep in step with ``too_large`` in server/src/glassbowl_server/rules/rounds.py. A round that lets earlier winners win again draws from the whole list, and
 * one that leaves them out loses every earlier round's winners, counted at full size. */
export function oversizedRounds(entries: number, rounds: readonly Pick<Round, 'number' | 'prize' | 'winners' | 'prior_winners'>[]): Oversized[] {
  const oversized: Oversized[] = []
  let earlier = 0
  for (const round of [...rounds].sort((a, b) => a.number - b.number)) {
    const earlierWinners = round.prior_winners === 'EXCLUDE' ? earlier : 0
    const maximum = Math.max(entries - earlierWinners, 0)
    if (round.winners > maximum) oversized.push({ number: round.number, prize: round.prize, winners: round.winners, maximum, earlierWinners })
    earlier += round.winners
  }
  return oversized
}

/** "Round 2 · Hampers asks for 8 winners, but the list has 5 entries.", in the server's words: keep in step
 * with ``TooLarge.message`` in server/src/glassbowl_server/rules/rounds.py. */
export function oversizedWords({ number, prize, winners, maximum, earlierWinners }: Oversized): string {
  const name = prize ? `Round ${number} · ${prize}` : `Round ${number}`
  const asks = `${name} asks for ${counted(winners, 'winner', 'winners')}`
  if (earlierWinners === 0) return `${asks}, but the list has ${counted(maximum, 'entry', 'entries')}.`
  const left = maximum > 0 ? `only ${counted(maximum, 'entry is', 'entries are')}` : 'no entries are'
  return `${asks}, but ${left} left once earlier rounds’ ${counted(earlierWinners, 'winner is', 'winners are')} left out.`
}

/** A round not started yet that can't have all its winners from the entries it draws from (its
 * ``eligible`` count, of the list's ``entries``): only an event locked before the lock checked
 * rounds has one. The server refuses its first batch (``check_first_batch``), so the round is
 * edited first. */
export function unstartedOversized(round: RoundState, entries: number): Oversized | null {
  if (round.batches.length > 0 || round.winners <= round.eligible) return null
  return { number: round.number, prize: round.prize, winners: round.winners, maximum: round.eligible, earlierWinners: entries - round.eligible }
}
