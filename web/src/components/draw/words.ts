/** The draw's fixed wording, in one place, so the console, the projector and the public record say
 * the same thing. Before a batch is locked in, nothing names its random number. */
import { counted, formatCount } from '../../lib/counts'
import { formatRound } from '../../public/drand'
import { shortHash } from '../ui/shortHash'

/** A batch's status as the draw pieces show it (not the API's ``BatchStatus``). */
export type BatchDisplayStatus = 'drawn' | 'locked' | 'aside' | 'next' | 'mismatch'

/** Who's in the bowl for the next batch, and who's left out of it this round. */
export type BowlCountData = { inBowl: number; winners: number; redrawn: number }

/** A round's next batch that needs more entries than the round has left: how many can win, how
 * many it needs, and the latest batch when its redraws took some (voiding it puts them back). */
export type Shortfall = { eligible: number; needs: number; voidBatch: number | null }

const BATCH_STATUS_LABELS: Record<BatchDisplayStatus, string> = {
  drawn: 'Drawn',
  locked: 'Locked in',
  aside: 'Set aside',
  next: 'Not drawn yet',
  mismatch: 'Doesn’t match',
}

/** What went wrong with a batch's public random number, for the server's two reasons for setting
 * a batch aside (see docs/product/draws.md): "The public random number didn’t arrive in time". */
const LATE_NUMBER_CAUSES: Readonly<Record<string, string>> = {
  BeaconUnavailable: 'didn’t arrive in time',
  BeaconSignatureInvalid: 'failed its signature check',
}

/** The cause for a server's reason, or null for the organiser's own. */
export const lateNumberCause = (reason: string | null): string | null =>
  reason !== null && Object.hasOwn(LATE_NUMBER_CAUSES, reason) ? LATE_NUMBER_CAUSES[reason] : null

/** "#24,815,903": a drand round as every line here names it. */
const roundNumber = (beaconRound: number) => `#${formatRound(beaconRound)}`

/** "drand round #24,815,903", for tight spots. */
export const drandRound = (beaconRound: number) => `drand round ${roundNumber(beaconRound)}`

/** "public random number (drand round #24,815,903)". */
export const publicRandomNumber = (beaconRound: number) => `public random number (${drandRound(beaconRound)})`

/** "public random number #24,815,903", the short form the bowl's lines use. */
const shortPublicRandomNumber = (beaconRound: number) => `public random number ${roundNumber(beaconRound)}`

/** The honesty caption under the bowl in three parts, around where its winners come from (the
 * part the projector sets in bold): it names the number only once the batch is locked in. */
export function bowlCaptionParts(beaconRound: number | null): readonly [string, string, string] {
  const source = beaconRound === null ? 'a public random number drawn after lock-in' : shortPublicRandomNumber(beaconRound)
  return ['The bowl only shows the winners. They come from ', source, '.']
}

/** The honesty caption under the bowl: "The bowl only shows the winners. They come from public
 * random number #24,816,120." */
export const bowlCaption = (beaconRound: number | null) => bowlCaptionParts(beaconRound).join('')

/** The promise for a batch locked in, under the projector's bowl and on its proof strip. */
export const lockedBeforeLine = 'Locked in before the public random number existed'

/** "4e1a…c09f": a batch's commitment cut the same way wherever it's shown, so an attendee can
 * compare the projector with the public record by eye. The verifier checks the full hash. */
export const shortCommitment = (commitmentHash: string) => shortHash(commitmentHash, 4, 4)

/** What the projector and the record's batch rows call a batch's commitment, so the two can't
 * drift apart. */
export const COMMITMENT_NAME = 'Locked in'

/** "Locked in 4e1a…c09f": a batch's commitment, named and cut as the public record shows it. */
export const commitmentLabel = (commitmentHash: string) => `${COMMITMENT_NAME} ${shortCommitment(commitmentHash)}`

/** "Next: Batch 4 · 3 winners · not locked in yet"; naming its round (``withRound``), "Next: Round 2 ·
 * batch 4 · 3 winners · not locked in yet". */
export function nextBatchLine({ withRound, batch, winners }: { withRound?: number; batch: number; winners: number }): string {
  const which = withRound === undefined ? `Batch ${batch}` : `Round ${withRound} · batch ${batch}`
  return `Next: ${which} · ${counted(winners, 'winner', 'winners')} · not locked in yet`
}

/** "Locked in · waiting for public random number #24,816,120". */
export const waitingLine = (beaconRound: number) => `Locked in · waiting for ${shortPublicRandomNumber(beaconRound)}`

/** "Locked in · public random number #24,816,120 arriving now…": the countdown's last moment. */
export const arrivingLine = (beaconRound: number) => `Locked in · ${shortPublicRandomNumber(beaconRound)} arriving now…`

/** "Public random number (drand round #24,816,120) is in", at the start of a line. */
export const numberInLine = (beaconRound: number) => `Public random number (${drandRound(beaconRound)}) is in`

/** The label on every illustration of a draw (the home page's demo, how it works' stage). */
export const ILLUSTRATION_TAG = 'Illustration · not a real draw'

/** "Drawn", "Locked in", "Set aside", "Not drawn yet" or "Doesn’t match". */
export const batchStatusLabel = (status: BatchDisplayStatus) => BATCH_STATUS_LABELS[status]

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

/** "Round 1 has too few entries left to draw: only 4 can win, and the next batch needs 5. Void batch
 * 1 to put its entries back.", the server's words for the draw it refuses. Keep in step with
 * ``Shortfall`` in server/src/glassbowl_server/rules/rounds.py. */
export function shortfallWords(round: number, { eligible, needs, voidBatch }: Shortfall): string {
  const canWin = eligible > 0 ? `only ${formatCount(eligible)} can win` : 'none can win'
  const sentence = `Round ${round} has too few entries left to draw: ${canWin}, and the next batch needs ${formatCount(needs)}.`
  return voidBatch === null ? sentence : `${sentence} Void batch ${voidBatch} to put its entries back.`
}
