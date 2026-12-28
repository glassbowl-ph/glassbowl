/** The draw's fixed wording, in one place, so the console, the projector and the public record say
 * the same thing. Before a batch is locked in, nothing names its random number. */

export type BatchStatus = 'drawn' | 'locked' | 'aside' | 'next' | 'mismatch'

/** Who's in the bowl for the next batch, and who's left out of it this round. */
export type BowlCountData = { inBowl: number; winners: number; redrawn: number }

const BATCH_STATUS_LABELS: Record<BatchStatus, string> = {
  drawn: 'Drawn',
  locked: 'Locked in',
  aside: 'Set aside',
  next: 'Not drawn yet',
  mismatch: 'Doesn’t match',
}

const formatCount = (n: number) => n.toLocaleString('en-US')

const counted = (n: number, one: string, many: string) => `${formatCount(n)} ${n === 1 ? one : many}`

/** "drand round #24,815,903", for tight spots. */
export const drandRound = (beaconRound: number) => `drand round #${formatCount(beaconRound)}`

/** "public random number (drand round #24,815,903)". */
export const publicRandomNumber = (beaconRound: number) => `public random number (${drandRound(beaconRound)})`

/** The honesty caption under the bowl: it names the number only once the batch is locked in. */
export function bowlCaption(beaconRound: number | null): string {
  const source =
    beaconRound === null
      ? 'a public random number drawn after lock-in'
      : `public random number #${formatCount(beaconRound)}`
  return `The bowl only shows the winners. They come from ${source}.`
}

/** "Next: Batch 4 · 3 winners · not locked in yet". */
export const nextBatchLine = ({ batch, winners }: { batch: number; winners: number }) =>
  `Next: Batch ${batch} · ${counted(winners, 'winner', 'winners')} · not locked in yet`

/** "Locked in · waiting for public random number #24,816,120". */
export const waitingLine = (beaconRound: number) =>
  `Locked in · waiting for public random number #${formatCount(beaconRound)}`

/** "Drawn", "Locked in", "Set aside", "Not drawn yet" or "Doesn’t match". */
export const batchStatusLabel = (status: BatchStatus) => BATCH_STATUS_LABELS[status]

/** "1 redraw", "2 redraws". */
export const redrawsLabel = (redraws: number) => counted(redraws, 'redraw', 'redraws')

/** ["398 in the bowl", "10 winners and 1 redrawn entry left out"]; just the first line when nobody
 * is left out. */
export function bowlCountLines({ inBowl, winners, redrawn }: BowlCountData): readonly [string] | readonly [string, string] {
  const leftOut = [
    winners > 0 && counted(winners, 'winner', 'winners'),
    redrawn > 0 && counted(redrawn, 'redrawn entry', 'redrawn entries'),
  ].filter((part): part is string => typeof part === 'string')
  const inTheBowl = `${formatCount(inBowl)} in the bowl`
  return leftOut.length > 0 ? [inTheBowl, `${leftOut.join(' and ')} left out`] : [inTheBowl]
}
