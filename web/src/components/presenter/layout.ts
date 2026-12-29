/** How a screen of the projector's winners stands: one alone (one at a time), up to three in a row,
 * or the 5 × 2 grid. */
export type WinnerLayout = 'one' | 'few' | 'grid'

/** The most winners that stand in a row; more go in the grid. */
const FEW = 3

/** The layout for a screen of ``count`` winners, or one at a time. */
export const winnerLayout = (count: number, oneAtATime = false): WinnerLayout => {
  if (oneAtATime) return 'one'
  return count <= FEW ? 'few' : 'grid'
}
