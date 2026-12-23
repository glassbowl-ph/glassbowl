import type { RevealMode } from '../api'
import type { PublicBatchStatus } from '../public/publicApi'

/** What the presenter window puts on screen, worked out from the public index as it moves.
 *
 * - A batch that's newly locked in, or newly void, takes over the screen at once: the countdown
 *   is the drumroll, and a void is said plainly.
 * - Batches newly revealed go up in the locked-in order. Usually that's the one just drawn;
 *   several arrive together when a round with live view off ends, or when the window catches up
 *   after losing its connection, and the operator presses Next to go from one to the next.
 * - The operator presses Next through a batch's screens: groups of 10 in whole-batch mode, one
 *   winner at a time otherwise. Past the last, the screen goes back to "between draws".
 * - When the window opens, it shows the event's newest batch. */

export type BatchKey = `${number}/${number}`

export const keyOf = (batch: { round: number; batch: number }): BatchKey => `${batch.round}/${batch.batch}`

export const WINNERS_PER_SCREEN = 10

export type ShowState = {
  /** The batch on screen; ``null`` is "between draws". */
  current: BatchKey | null
  /** Revealed batches waiting for their turn, in order. */
  queue: BatchKey[]
  /** Which of the current batch's screens is up. */
  step: number
  /** Each batch's status as last seen; ``null`` before the first index. */
  known: Record<BatchKey, PublicBatchStatus> | null
  /** Each batch's newest result path as last seen: a new one on a revealed batch is a redraw. */
  results: Record<BatchKey, string>
}

export const initialShow: ShowState = { current: null, queue: [], step: 0, known: null, results: {} }

type IndexBatch = { round: number; batch: number; status: PublicBatchStatus; result: string }

export type ShowAction =
  | { type: 'index'; batches: IndexBatch[] }
  /** ``key`` is the batch the operator saw when pressing, and ``screens`` how many screens it has
   * in its reveal mode; a press meant for a batch no longer on screen is dropped, so a quick
   * double press can't skip the next batch. */
  | { type: 'next'; key: BatchKey | null; screens: number }
  | { type: 'previous'; key: BatchKey | null; screens: number }

export function showReducer(state: ShowState, action: ShowAction): ShowState {
  switch (action.type) {
    case 'index':
      return onIndex(state, action.batches)
    case 'next': {
      if (action.key !== state.current) return state
      const step = Math.min(state.step, action.screens - 1)
      if (step + 1 < action.screens) return { ...state, step: step + 1 }
      if (!state.current || state.known?.[state.current] !== 'REVEALED') return state // countdown or void
      const [current = null, ...queue] = state.queue
      return { ...state, current, queue, step: 0 }
    }
    case 'previous': {
      if (action.key !== state.current) return state
      const step = Math.min(state.step, action.screens - 1)
      return step > 0 ? { ...state, step: step - 1 } : state
    }
  }
}

function onIndex(state: ShowState, batches: IndexBatch[]): ShowState {
  const known = Object.fromEntries(batches.map((b) => [keyOf(b), b.status])) as Record<BatchKey, PublicBatchStatus>
  const results = Object.fromEntries(batches.map((b) => [keyOf(b), b.result])) as Record<BatchKey, string>
  const latest = batches.at(-1)
  if (state.known === null) {
    return { current: latest ? keyOf(latest) : null, queue: [], step: 0, known, results }
  }
  const before = state.known
  // Newly revealed, in order, and revealed batches with a new result (a redraw), which go back up.
  const fresh = [...new Set(batches.map(keyOf))].filter(
    (key) => known[key] === 'REVEALED' && (before[key] !== 'REVEALED' || state.results[key] !== results[key]),
  )
  // Waiting batches stay waiting, unless voided since.
  const waiting = [...state.queue, ...fresh.filter((key) => !state.queue.includes(key))].filter(
    (key) => known[key] === 'REVEALED',
  )
  if (latest && latest.status !== 'REVEALED' && before[keyOf(latest)] !== latest.status) {
    // Locked in or voided: on screen at once; anything revealed and not yet shown waits.
    return { current: keyOf(latest), queue: waiting.filter((key) => key !== keyOf(latest)), step: 0, known, results }
  }
  if (fresh.length === 0) return { ...state, queue: waiting, known, results }
  const onScreen = state.current
  if (onScreen !== null && before[onScreen] === 'REVEALED' && known[onScreen] === 'REVEALED') {
    // A batch is up: a redraw in it updates it where it stands; other batches wait their turn.
    return { ...state, queue: waiting.filter((key) => key !== onScreen), known, results }
  }
  const [current, ...queue] = waiting
  return { current, queue, step: 0, known, results }
}

/** Revealed batches the show has gone past: neither on screen nor waiting their turn. */
export function pastOf(state: ShowState): BatchKey[] {
  const known = state.known ?? {}
  return (Object.keys(known) as BatchKey[]).filter(
    (key) => known[key] === 'REVEALED' && key !== state.current && !state.queue.includes(key),
  )
}

/** How many screens a revealed batch of ``winners`` takes in ``mode``. */
export function screensOf(winners: number, mode: RevealMode): number {
  if (winners === 0) return 1
  return mode === 'one' ? winners : Math.ceil(winners / WINNERS_PER_SCREEN)
}

/** The winners on screen ``step``, by their positions in the batch. */
export function winnersOn(winners: number, mode: RevealMode, step: number): { from: number; to: number } {
  if (mode === 'one') return { from: step, to: step + 1 }
  const from = step * WINNERS_PER_SCREEN
  return { from, to: Math.min(winners, from + WINNERS_PER_SCREEN) }
}
