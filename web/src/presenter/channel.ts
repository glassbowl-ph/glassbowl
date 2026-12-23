import type { RevealMode } from '../api'
import { presenterPath } from '../paths'
import type { Theme } from '../theme/theme'

/** What the console and the presenter window (``/events/:id/present``, issue #21) say to each
 * other. They run in the same browser, so they talk over a ``BroadcastChannel`` named per event;
 * nothing goes through the server.
 *
 * - ``ping``: the console asks whether a presenter window is open; each open one answers with
 *   ``status``.
 * - ``status``: sent by the presenter window when it opens, when asked, and whenever what it
 *   shows or its connection changes.
 * - ``closed``: sent by the presenter window as it closes (``pagehide``).
 * - ``reveal-modes``: how the operator wants each round's batches shown, as picked in the console
 *   this session (rounds left out use the round's saved mode). Sent whenever it changes and
 *   whenever a presenter window appears, so the two never disagree.
 * - ``projector-theme``: the projector's colours, picked in the console's pre-draw check (dark by
 *   default; light for a bright room). Sent whenever it changes and whenever a presenter window
 *   appears. It's the projector's own, apart from the operator's theme toggle.
 * - ``next``: the operator pressed Next: the presenter shows the next screen of winners.
 * - ``nudge``: the console's stream brought a record: the presenter checks for news at once. */
export type PresenterMessage =
  | { type: 'ping' }
  | { type: 'closed' }
  | { type: 'reveal-modes'; modes: Record<number, RevealMode> }
  | { type: 'projector-theme'; theme: Theme }
  | { type: 'next' }
  | { type: 'nudge' }
  | {
      type: 'status'
      /** Whether the presenter window can reach the server. */
      online: boolean
      /** The batch on screen and how many of its winners are shown so far. */
      showing: { round: number; batch: number; shown: number; total: number } | null
      /** Whether Next does anything: more winners, a batch waiting, or the QR code screen. */
      more: boolean
      /** Revealed batches ("round/batch") the window has already gone past, so the console can
       * tell a batch that was shown from one that isn't up yet. */
      past: string[]
    }

export type PresenterStatus = Extract<PresenterMessage, { type: 'status' }>

export const channelName = (eventId: string) => `glassbowl-presenter-${eventId}`

/** Opens the presenter window, or brings it to the front if it's open. */
export function openPresenter(eventId: string) {
  window.open(presenterPath(eventId), `glassbowl-presenter-${eventId}`, 'popup')
}

/** The channel to the presenter window, or ``null`` where the browser has none. */
export function presenterChannel(eventId: string): BroadcastChannel | null {
  return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(channelName(eventId))
}

/** The projector's classes for its theme: dark by default, ``projector--light`` for a bright room. */
export const projectorClass = (theme: Theme) => (theme === 'light' ? 'projector projector--light' : 'projector')

const projectorThemeKey = (eventId: string) => `glassbowl-projector-theme-${eventId}`

/** The projector colours picked for this event in this browser, so a reopened presenter window
 * or console starts with them: dark unless light was picked. */
export function savedProjectorTheme(eventId: string): Theme {
  try {
    return localStorage.getItem(projectorThemeKey(eventId)) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

export function saveProjectorTheme(eventId: string, theme: Theme): void {
  try {
    localStorage.setItem(projectorThemeKey(eventId), theme)
  } catch {
    // Storage blocked: the channel still carries the choice while both windows are open.
  }
}
