import { formatCount } from '../../lib/counts'
import {
  EVENT_PASS_ENTRIES,
  EVENT_PASS_OPERATORS,
  EVENT_PASS_PRICE,
  FREE_ENTRIES,
  FREE_LIVE_EVENTS,
  FREE_ROUNDS,
  PLAN_NAMES,
} from '../../setup/plan'

/** One plan as the public pages describe it: the home page's tickets and the pricing page's. Built
 * from ``setup/plan.ts``, so the copy can't drift from the limits (docs/product/plans-and-payments.md). */
export type PlanCopy = {
  name: string
  /** What the ticket's stub says: "ADMIT ONE", "EVENT PASS". */
  code: string
  price: string
  /** Beside the price on the pricing page. */
  per: string
  /** Beside the price on the home page's smaller ticket. */
  perShort?: string
  /** The plan in one line, for the home page. */
  summary: string
  /** What it allows, for the pricing page. */
  features: string[]
  featured: boolean
  /** The pricing page's button: "Start free", "Buy Event Pass · $9". */
  action: string
  /** The plan as an offer, for search engines (``seo/site.ts``). */
  offer: string
}

export const FREE_PLAN: PlanCopy = {
  name: PLAN_NAMES.FREE,
  code: 'ADMIT ONE',
  price: '$0',
  per: `up to ${formatCount(FREE_ENTRIES)} entries`,
  summary: `Up to ${formatCount(FREE_ENTRIES)} entries · ${FREE_ROUNDS} rounds · just you`,
  // The entries are said beside the price ("up to 1,000 entries"), so the list starts at the rounds.
  features: [
    `Up to ${FREE_ROUNDS} rounds`,
    'Just you, the owner',
    `${FREE_LIVE_EVENTS} live free events at a time`,
    'Anyone can check every draw',
    '“Powered by Glassbowl” on screen',
  ],
  featured: false,
  action: 'Start free',
  offer: `Up to ${formatCount(FREE_ENTRIES)} entries, up to ${FREE_ROUNDS} rounds, ${FREE_LIVE_EVENTS} live events at a time.`,
}

export const EVENT_PASS_PLAN: PlanCopy = {
  name: PLAN_NAMES.PASS,
  code: 'EVENT PASS',
  price: EVENT_PASS_PRICE,
  per: 'per event',
  perShort: 'per event, paid once',
  summary: `Up to ${formatCount(EVENT_PASS_ENTRIES)} entries · up to ${EVENT_PASS_OPERATORS} operators`,
  features: [
    `Up to ${formatCount(EVENT_PASS_ENTRIES)} entries`,
    'Unlimited rounds',
    `Up to ${EVENT_PASS_OPERATORS} operators to run the draw with you`,
    'Your logo on the projector',
    'Everything in Free',
  ],
  featured: true,
  action: `Buy ${PLAN_NAMES.PASS} · ${EVENT_PASS_PRICE}`,
  offer: `One event, up to ${formatCount(EVENT_PASS_ENTRIES)} entries, unlimited rounds. Paid once, no subscription.`,
}

export const PLANS = [FREE_PLAN, EVENT_PASS_PLAN] as const

/** No plan above the Event Pass yet (#74, #50): one quiet line, nothing to click. */
export const LARGER_EVENTS = { question: `Bigger than ${formatCount(EVENT_PASS_ENTRIES)} entries?`, answer: 'Coming soon.' }

/** The two plans side by side: a row per limit, Free's value then the Event Pass's. */
export const PLAN_COMPARISON: { what: string; free: string; pass: string }[] = [
  { what: 'Price', free: FREE_PLAN.price, pass: `${EVENT_PASS_PLAN.price} ${EVENT_PASS_PLAN.per}` },
  { what: 'Entries', free: `up to ${formatCount(FREE_ENTRIES)}`, pass: `up to ${formatCount(EVENT_PASS_ENTRIES)}` },
  { what: 'Rounds', free: `up to ${FREE_ROUNDS}`, pass: 'Unlimited' },
  { what: 'Operators to run the draw', free: 'Just you', pass: `Up to ${EVENT_PASS_OPERATORS}` },
  { what: 'On the projector', free: '“Powered by Glassbowl”', pass: 'Your logo' },
  { what: 'Live events at a time', free: `${FREE_LIVE_EVENTS} free events`, pass: 'Not counted' },
  { what: 'Anyone can check every draw', free: 'Free', pass: 'Free' },
]
