/** The example every public page draws from: the Spring Fair Raffle 2027 (the prototypes'
 * fixture, plans/prototypes/demo-event.js). Home's demo and how it works' illustration take their
 * list and their shared batch from here, so the two can't name different winners for the same
 * public random number. Made up: never a real event's. */

/** The event's locked-in list: its size and its fingerprint, shortened for reading. */
export const DEMO_LIST = { entries: 409, fingerprint: '9f3c…7b14' } as const

/** Round 2 · Door prizes, batch 3: its drand round, its winners in locked-in order, its reserves
 * (the fixture lists none, so these are spare non-winners) and how many entries were still in the
 * bowl (earlier winners, and an entry redrawn this round, left out). */
export const DEMO_BATCH = {
  round: 2,
  batch: 3,
  beaconRound: 24_815_903,
  winners: ['GB-0151', 'GB-0214', 'GB-0301'],
  reserves: ['GB-0189', 'GB-0012'],
  inBowl: 401,
} as const
