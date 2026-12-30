/** The bowl's motion timings, in ms, from the motion tokens (tokens.css). */
export type BowlTimings = { lift: number; stagger: number; revealStill: number }

/** The plan's values, for when the tokens can't be read (jsdom, a stylesheet not loaded). */
export const DEFAULT_TIMINGS: BowlTimings = { lift: 1150, stagger: 450, revealStill: 300 }

/** The longest a batch's lifts are spread over, from the first to the last: a screenful of ten
 * winners keeps the full stagger; a bigger batch (batch size isn't capped) lifts faster, so the
 * console and the record never take minutes to show it. */
export const MAX_LIFT_SPREAD_MS = 9 * DEFAULT_TIMINGS.stagger

/** The gap between lifts for a batch of ``count``: ``stagger``, shortened so the spread stays within
 * ``MAX_LIFT_SPREAD_MS``. */
export const liftStagger = (count: number, stagger: number): number =>
  count > 1 ? Math.min(stagger, MAX_LIFT_SPREAD_MS / (count - 1)) : stagger

const TOKENS: Record<keyof BowlTimings, `--${string}`> = {
  lift: '--duration-lift',
  stagger: '--duration-lift-stagger',
  revealStill: '--duration-reveal-still',
}

/** "1150ms" or "1.15s" in ms; null for anything else. */
export function parseDuration(value: string): number | null {
  const match = /^\s*(\d+(?:\.\d+)?|\.\d+)(ms|s)\s*$/.exec(value)
  if (!match) return null
  const amount = Number(match[1])
  return match[2] === 's' ? amount * 1000 : amount
}

/** The timings as `host` inherits them, each falling back to its default. */
export function readTimings(host: Element): BowlTimings {
  const style = getComputedStyle(host)
  const read = (key: keyof BowlTimings) => parseDuration(style.getPropertyValue(TOKENS[key])) ?? DEFAULT_TIMINGS[key]
  return { lift: read('lift'), stagger: read('stagger'), revealStill: read('revealStill') }
}
