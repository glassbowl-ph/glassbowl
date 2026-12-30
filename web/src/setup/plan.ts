import type { EventSummary } from '../api'
import { formatCount } from '../lib/counts'

/** What each plan allows and the Event Pass costs, for the copy (the pricing page). The server's limits (``rules/plans.py``) decide
 * what it covers, and the Event Pass product's price in Polar (``GB_POLAR_EVENT_PASS_PRODUCT``) what it costs: keep
 * the price here in step with it. */
export const FREE_ENTRIES = 1_000
export const FREE_ROUNDS = 3
/** Free events one account may have live at once (``FREE_LIVE_EVENTS`` on the server). */
export const FREE_LIVE_EVENTS = 2
export const EVENT_PASS_ENTRIES = 3_000
/** Operators an Event Pass event may have, invited ones included (``PASS_OPERATORS`` in ``rules/plans.py``). */
export const EVENT_PASS_OPERATORS = 3
export const EVENT_PASS_PRICE = '$9'
/** For help with a payment; not an offer of a bigger plan (none yet: #50). */
export const CONTACT = 'hello@glassbowl.app'

/** Each plan's name, as the app and the public pages write it. */
export const PLAN_NAMES = { FREE: 'Free', PASS: 'Event Pass', CUSTOM: 'Custom plan' } as const

export const planName = (event: EventSummary) => PLAN_NAMES[event.plan]

/** "Free · up to 1,000 entries". */
export const planSummary = (event: EventSummary) =>
  `${planName(event)} · up to ${formatCount(event.limits.entries)} entries`

/** Whether ``total`` entries are more than the event's plan takes. */
export const overPlan = (event: EventSummary, total: number) => total > event.limits.entries

/** Whether buying the Event Pass would cover ``total`` entries: only from Free, and only up to
 * the pass's limit. Over it, no plan does yet. */
export const passCovers = (event: EventSummary, total: number) =>
  event.plan === 'FREE' && total <= EVENT_PASS_ENTRIES

/** What to say about a file that is more than the plan takes: ``opening`` is the sentence naming the
 * size ("That's 200 over Free's limit of 1,000 entries."), then the way out. ``then`` is what carrying on
 * means here ("continue", "import this one") and ``where`` where the pass is bought ("at Check IDs").
 * Over the pass too, carrying on still works, but Check IDs won't let the list past. While an Event Pass
 * payment is on its way (``paying``), it says so instead of offering one. */
export function overPlanWords(
  event: EventSummary,
  total: number,
  { opening, then, where, paying }: { opening: string; then: string; where: string; paying: boolean },
): string {
  if (!passCovers(event, total)) {
    return `${opening} The Event Pass, up to ${formatCount(EVENT_PASS_ENTRIES)} entries, is the largest plan for now: you can ${then}, but you’ll need a smaller list to get past Check IDs.`
  }
  if (paying) return `${opening} Your Event Pass is on its way, so you can ${then}.`
  const pass = event.role === 'owner' ? `buy an Event Pass ${where}` : 'ask the owner for an Event Pass'
  return `${opening} Use a smaller file, or ${then} and ${pass}.`
}
