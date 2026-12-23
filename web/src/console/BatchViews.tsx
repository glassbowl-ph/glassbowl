import { type Batch, winnersExportUrl } from '../api'
import { LockIcon, ProjectorIcon, WinnerIcon } from '../components/icons'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { buttonClass } from '../components/ui/buttonClass'
import { clock } from '../lib/time'
import type { PresenterStatus } from '../presenter/channel'
import { formatRound } from '../public/drand'

import { replacedBefore } from './progress'

const timeOfDay = (at: number) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(at)

/** Screen 4.2's countdown: the batch is locked in, its random number not out yet; ``again`` when
 * it was locked in afresh after a late random number (4.6). */
export function CountdownCard({ batch, lockedAt, now, again = false }: {
  batch: Batch
  lockedAt?: number
  now: number
  again?: boolean
}) {
  const left = (Date.parse(batch.reveal_at) - now) / 1000
  const locked = lockedAt ? `Locked in${again ? ' again' : ''} at ${timeOfDay(lockedAt)}. ` : ''
  const number = again ? 'The new random number' : 'The random number'
  return (
    <div className="batch-countdown">
      <div className="batch-countdown__text">
        <p className="batch-countdown__label">
          <LockIcon />
          Locked in{again ? ' again' : ''} · batch {batch.batch}
        </p>
        <p>
          {left > 0
            ? `${locked}${number} arrives in about ${Math.ceil(left)} ${Math.ceil(left) === 1 ? 'second' : 'seconds'}, and everyone sees the result at the same time.`
            : `${locked}${number} is due now; the result appears as soon as it arrives.`}
        </p>
      </div>
      <p className="batch-countdown__time" aria-hidden="true">
        {clock(left)}
      </p>
    </div>
  )
}

/** Screen 4.3's result: the batch's winners in the locked-in order. While the presenter window has
 * more to show (more screens of winners, or batches waiting their turn), Next there moves it on. */
export function ResultCard({ eventId, batch, held, alternatesLeft, presenter, onPresenterNext }: {
  eventId: string
  batch: Batch
  /** How many more redraws the batch can take; ``null`` once it can't be redrawn at all. */
  alternatesLeft: number | null
  /** Live view is off and the round isn't complete: the projector holds the winners. */
  held: boolean
  presenter: PresenterStatus | null
  onPresenterNext: () => void
}) {
  const more = presenter?.online === true && presenter.more
  return (
    <section className="batch-result" aria-labelledby={`batch-${batch.round}-${batch.batch}`}>
      <div className="batch-result__head">
        <h2 id={`batch-${batch.round}-${batch.batch}`} className="batch-result__title">
          Batch {batch.batch} · drawn
        </h2>
        <Badge kind="verified">Checked</Badge>
        <code className="batch-result__beacon">random number {formatRound(batch.beacon_round)}</code>
        {alternatesLeft !== null && <span className="batch-result__alternates">
          {alternatesLeft === 0 ? 'No alternates left' : `${alternatesLeft} ${alternatesLeft === 1 ? 'alternate' : 'alternates'} left for redraws`}
        </span>}
      </div>
      <ol className="batch-result__winners">
        {batch.winners.map((winner) => (
          <li key={winner.id}>
            <WinnerIcon />
            {/* Screen 4.3: the name the room hears first, its ID beside it in mono. */}
            <span className="batch-result__name">{winner.label || winner.id}</span>
            {winner.label && winner.label !== winner.id ? <span className="batch-result__id">{winner.id}</span> : <span />}
          </li>
        ))}
      </ol>
      <p>
        <WinnersDownload eventId={eventId} batch={batch} />
      </p>
      <p className="batch-result__presenter">
        <ProjectorIcon />
        {presenterNote(batch, held, presenter)}
        {more && (
          <Button variant="secondary" size="small" onClick={onPresenterNext}>
            Next on projector
          </Button>
        )}
      </p>
    </section>
  )
}

function presenterNote(batch: Batch, held: boolean, presenter: PresenterStatus | null): string {
  if (!presenter) return 'The presenter window isn’t open.'
  if (!presenter.online) return 'The presenter window has lost its connection.'
  if (held) {
    return `Live view is off for this round: the projector holds the winners until round ${batch.round} is complete.`
  }
  const showing = presenter.showing
  if (!showing || showing.round !== batch.round || showing.batch !== batch.batch) {
    // ``past`` is missing from a presenter window still on an older version of the app.
    if (presenter.past?.includes(`${batch.round}/${batch.batch}`)) return 'Shown on the projector.'
    return 'The presenter window is open; this batch isn’t on screen yet.'
  }
  if (showing.shown >= showing.total) {
    return `On the projector: ${showing.total === 1 ? 'the winner' : `all ${showing.total} winners`} shown.`
  }
  return `On the projector: ${showing.shown} of ${showing.total} winners shown.`
}

/** Every batch of the round, with what became of it. */
export function BatchTable({ eventId, batches, now }: { eventId: string; batches: Batch[]; now: number }) {
  return (
    <section className="batches" aria-labelledby="batches-heading">
      <h2 id="batches-heading" className="label muted">
        Batches
      </h2>
      <div className="table">
        <table>
          <thead>
            <tr>
              <th scope="col">Batch</th>
              <th scope="col">Winners</th>
              <th scope="col">Status</th>
              <th scope="col">Random number</th>
              <th scope="col">Winners file</th>
            </tr>
          </thead>
          <tbody>
            {batches.map((batch, i) => (
              // A voided batch and the one locked in again share a number. The list only ever grows
              // at the end (commit order), so its position is a stable key.
              <tr key={i} className={batch.status === 'VOIDED' ? 'batches__void' : undefined}>
                <td>
                  Batch {batch.batch}
                  {lockedInAgain(batches, i) && <span className="batches__again"> · locked in again</span>}
                </td>
                <td className="table__text">{winnersText(batch)}</td>
                <td>
                  <BatchBadge batch={batch} />
                </td>
                <td>
                  {batch.status === 'COMMITTED' ? (
                    `arrives in ${clock((Date.parse(batch.reveal_at) - now) / 1000)}`
                  ) : (
                    // A voided batch keeps the round it was locked in to; its number was never used.
                    <>
                      <code className="batches__beacon">{formatRound(batch.beacon_round)}</code>
                      {batch.status === 'VOIDED' && <span className="muted"> · not used</span>}
                    </>
                  )}
                </td>
                <td>
                  <WinnersDownload eventId={eventId} batch={batch} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/** The batch's winners as CSV (replacements in place of the winners they replaced). A batch that
 * isn't revealed, or was voided, has no winners to download. */
function WinnersDownload({ eventId, batch }: { eventId: string; batch: Batch }) {
  if (batch.status !== 'REVEALED') return '–'
  return (
    <a
      href={winnersExportUrl(eventId, batch.round, batch.batch)}
      download
      className={buttonClass('secondary', 'small')}
      aria-label={`Download winners (CSV), batch ${batch.batch}`}
    >
      Download winners (CSV)
    </a>
  )
}

/** Whether ``batches[i]`` reuses the number of a voided batch before it (as the audit page says,
 * "locked in again"). */
function lockedInAgain(batches: Batch[], i: number): boolean {
  const batch = batches[i]
  return batches.slice(0, i).some((before) => before.batch === batch.batch && before.status === 'VOIDED')
}

/** "GB-0015 · GB-0128 · GB-0402 (for GB-0266)"; a redraw of a redraw keeps the whole chain, first
 * winner first: "T025 (for T006 → T049)". */
function winnersText(batch: Batch): string {
  if (batch.status === 'COMMITTED' || batch.winners.length === 0) return '–'
  return batch.winners
    .map((winner) => {
      const earlier = replacedBefore(batch, winner.id)
      return earlier.length > 0 ? `${winner.id} (for ${earlier.join(' → ')})` : winner.id
    })
    .join(' · ')
}


function BatchBadge({ batch }: { batch: Batch }) {
  if (batch.status === 'VOIDED') return <Badge kind="void" size="small" />
  if (batch.status === 'COMMITTED') {
    return (
      <Badge kind="pending" size="small">
        Locked in
      </Badge>
    )
  }
  const redraws = batch.replacements.length
  if (redraws > 0) {
    return (
      <Badge kind="redraw" size="small">
        {redraws === 1 ? '1 redraw' : `${redraws} redraws`}
      </Badge>
    )
  }
  return (
    <Badge kind="verified" size="small">
      Checked
    </Badge>
  )
}
