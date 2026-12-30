import type { RoundState } from '../api'
import { ProgressPips } from '../components/ui/ProgressPips'

import { pipsOf, progressLabel, progressOf, setAsideIn } from './progress'

/** The round's place in the draw, as a row of batch balls with its words beside them: "Batch 2 of
 * 4 · drawn · 1 set aside". ``current`` is the round drawing happens in. The console's rounds and
 * the event page show it. */
export function RoundProgress({ round, current }: { round: RoundState; current: RoundState | undefined }) {
  const aside = setAsideIn(round)
  const label = progressLabel(progressOf(round, current)) + (aside > 0 ? ` · ${aside} set aside` : '')
  return <ProgressPips pips={pipsOf(round, current)} label={label} />
}
