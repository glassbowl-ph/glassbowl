/** The bowl's motion timings, in ms, from the motion tokens (tokens.css). */
export type BowlTimings = { lift: number; stagger: number; settleMax: number; revealStill: number }

/** The plan's values, for when the tokens can't be read (jsdom, a stylesheet not loaded). */
export const DEFAULT_TIMINGS: BowlTimings = { lift: 1150, stagger: 450, settleMax: 2200, revealStill: 300 }

const TOKENS: Record<keyof BowlTimings, `--${string}`> = {
  lift: '--duration-lift',
  stagger: '--duration-lift-stagger',
  settleMax: '--duration-settle-max',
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
  return { lift: read('lift'), stagger: read('stagger'), settleMax: read('settleMax'), revealStill: read('revealStill') }
}
