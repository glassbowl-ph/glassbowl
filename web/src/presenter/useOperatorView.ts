import { useCallback, useEffect, useState } from 'react'

import { ApiError, getEvent, getRoundState, type RevealMode, type RoundState } from '../api'

/** What the public views leave out and the operator's own session fills in: the event's name,
 * each winner's display label (labels are private columns), each round's reveal mode, and the
 * rounds as the console sees them, for the control bar's next step. The presenter needs an
 * account on the event; if the session lapses meanwhile, the screen falls back to public IDs. */
export type OperatorView = {
  name: string | null
  /** The size of the locked-in list. */
  entries: number
  /** Whether the entry list is locked in (drawing needs it); ``null`` until known. */
  locked: boolean | null
  rounds: RoundState[]
  /** Display labels by entry ID. */
  labels: Record<string, string>
  modes: Record<number, RevealMode>
  /** The public version these were loaded for. */
  version: number | null
  /** No session, or not on this event: public IDs and saved modes only. */
  denied: boolean
}

const EMPTY: OperatorView = { name: null, entries: 0, locked: null, rounds: [], labels: {}, modes: {}, version: null, denied: false }

/** Refetched whenever the public ``version`` moves, for the ``rounds`` it has. */
export function useOperatorView(
  eventId: string,
  version: number | null,
  rounds: readonly number[],
): OperatorView & { refresh: () => void } {
  const [view, setView] = useState<OperatorView>(EMPTY)
  const denied = view.denied
  const wanted = rounds.join(',')
  // A batch drawn from this window: fetch again at once, before the public version moves.
  const [asked, setAsked] = useState(0)
  const refresh = useCallback(() => setAsked((n) => n + 1), [])

  useEffect(() => {
    if (denied || version === null) return
    let current = true
    const numbers = wanted ? wanted.split(',').map(Number) : []
    Promise.all([getEvent(eventId), ...numbers.map((n) => getRoundState(eventId, n))])
      .then(([event, ...states]) => {
        if (!current) return
        const labels: Record<string, string> = {}
        const modes: Record<number, RevealMode> = {}
        for (const state of states) {
          modes[state.number] = state.reveal_mode
          for (const batch of state.batches) {
            for (const winner of [...batch.winners, ...batch.replacements.map((r) => r.entry)]) {
              labels[winner.id] = winner.label
            }
          }
        }
        setView({ name: event.name, entries: event.entry_count, locked: event.frozen_at !== null, rounds: states, labels, modes, version, denied: false })
      })
      .catch((error: unknown) => {
        // Not signed in, or not on this event: public IDs it is. Anything else, try next time.
        if (current && error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          setView((was) => ({ ...was, denied: true }))
        }
      })
    return () => {
      current = false
    }
  }, [eventId, version, wanted, denied, asked])

  return { ...view, refresh }
}
