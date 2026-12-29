/** The home page's demo draw (HomeDemo.tsx): its example batches, and the steps of each loop. */

/** One example draw: a batch of the Spring Fair Raffle 2027, the demo event every page shows. */
export type DemoDraw = {
  /** "Round 1 · batch 1 · 1 winner". */
  batch: string
  /** The ticket's label: the prize, and which of the batch's winners this is. */
  prize: string
  name: string
  id: string
  /** The batch's drand round. */
  round: number
  /** Entries in the bowl: earlier winners, and an entry redrawn this round, are left out. */
  inBowl: number
}

/** Three batches, in the order they were drawn; one winner of each lifts. */
export const DEMO_DRAWS: readonly DemoDraw[] = [
  {
    batch: 'Round 1 · batch 1 · 1 winner',
    prize: 'Grand prize · winner',
    name: 'Marco Dela Cruz',
    id: 'GB-0067',
    round: 24_815_201,
    inBowl: 409,
  },
  {
    batch: 'Round 2 · batch 2 · 3 winners',
    prize: 'Door prizes · winner 3 of 3',
    name: 'Grace Okonkwo',
    id: 'GB-0329',
    round: 24_815_520,
    inBowl: 405,
  },
  {
    batch: 'Round 2 · batch 3 · 3 winners',
    prize: 'Door prizes · winner 2 of 3',
    name: 'Isabel Cruz',
    id: 'GB-0214',
    round: 24_815_903,
    inBowl: 401,
  },
]

/** Plays this many draws, then stops (WCAG 2.2.2): one per batch above. */
export const DEMO_LOOPS = DEMO_DRAWS.length
const COUNTDOWN = 3

/** Where a loop is: before lock-in, counting down, the number arriving, the lift, the winner up. */
export type DemoStep = { loop: number; at: 'next' | 'locked' | 'arriving' | 'drawing' | 'won'; left: number }

export const FIRST_STEP: DemoStep = { loop: 0, at: 'next', left: COUNTDOWN }

/** How long a step lasts, in ms; null while the ball is in the air (the bowl says when it lands). */
export function stepDuration(step: DemoStep): number | null {
  switch (step.at) {
    case 'next':
      return 1800
    case 'locked':
      return 1000
    case 'arriving':
      return 400
    case 'drawing':
      return null
    case 'won':
      return 3600
  }
}

/** The step after ``step``; null once the last loop's winner has been up for its time. */
export function nextStep(step: DemoStep): DemoStep | null {
  switch (step.at) {
    case 'next':
      return { ...step, at: 'locked', left: COUNTDOWN }
    case 'locked':
      return step.left > 1 ? { ...step, left: step.left - 1 } : { ...step, at: 'arriving' }
    case 'arriving':
      return { ...step, at: 'drawing' }
    case 'drawing':
      return { ...step, at: 'won' }
    case 'won':
      return step.loop + 1 < DEMO_LOOPS ? { loop: step.loop + 1, at: 'next', left: COUNTDOWN } : null
  }
}

