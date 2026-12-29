/** The home page's demo draw (HomeDemo.tsx): its example batches, and the steps of each loop. */

import { DEMO_BATCH, DEMO_LIST } from './demoEvent'

/** One example draw: a batch of the Spring Fair Raffle 2027, the demo event every page shows. */
export type DemoDraw = {
  /** The raffle's round, its batch, and how many winners the batch draws. */
  round: number
  batch: number
  winners: number
  /** The round's prize, and which of the batch's winners lifts (counting from 1). */
  prize: string
  place: number
  name: string
  id: string
  /** The batch's drand round. */
  beaconRound: number
  /** Entries in the bowl: earlier winners, and an entry redrawn this round, are left out. */
  inBowl: number
}

/** Three batches, in the order they were drawn; one winner of each lifts. */
export const DEMO_DRAWS: readonly DemoDraw[] = [
  { round: 1, batch: 1, winners: 1, prize: 'Grand prize', place: 1, name: 'Marco Dela Cruz', id: 'GB-0067', beaconRound: 24_815_201, inBowl: DEMO_LIST.entries },
  { round: 2, batch: 2, winners: 3, prize: 'Door prizes', place: 3, name: 'Grace Okonkwo', id: 'GB-0329', beaconRound: 24_815_520, inBowl: 405 },
  // How it works' illustration draws this batch too (demoEvent.ts).
  {
    round: DEMO_BATCH.round,
    batch: DEMO_BATCH.batch,
    winners: DEMO_BATCH.winners.length,
    prize: 'Door prizes',
    place: 2,
    name: 'Isabel Cruz',
    id: DEMO_BATCH.winners[1],
    beaconRound: DEMO_BATCH.beaconRound,
    inBowl: DEMO_BATCH.inBowl,
  },
]

/** The ticket's label: "Grand prize · winner", "Door prizes · winner 3 of 3". */
export const prizeLine = ({ prize, place, winners }: DemoDraw) =>
  `${prize} · ${winners === 1 ? 'winner' : `winner ${place} of ${winners}`}`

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

