import { memo, type ReactNode, useMemo } from 'react'

import { type Batch, type RoundState, winnersExportUrl } from '../api'
import { BatchStatusBadge } from '../components/draw/BatchStatusBadge'
import { BatchWinners } from '../components/draw/BatchWinners'
import { nextBatchOf, nextBatchWinners, replacementChains } from '../components/draw/rules'
import { Countdown } from '../components/draw/Countdown'
import { bowlCaption, drandRound, lateNumberCause, nextBatchLine, waitingLine } from '../components/draw/words'
import { LockIcon, ProjectorIcon, VoidIcon } from '../components/icons'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { buttonClass } from '../components/ui/buttonClass'
import { counted } from '../lib/counts'
import { clock, useSecondsLeft } from '../lib/time'
import { useReducedMotion } from '../lib/useReducedMotion'
import type { PresenterStatus } from '../presenter/channel'

import type { BatchBowl } from '../components/bowl/useBatchBowl'

import { STATUS_HEADING_ID } from './DrawCard'
import { batchesIn } from './progress'
import { WinnerRow } from './WinnerRow'

const TIME_OF_DAY = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const NO_CHAIN: readonly string[] = []

/** A set-aside batch's reason in words: the server's codes for a late number, or the operator's own. */
function voidReasonText(batch: Batch): string | null {
  const cause = lateNumberCause(batch.void_reason)
  return cause ? `The public random number ${cause}` : batch.void_reason
}

/** The draw card's status heading: it takes focus (by script only) as the batch moves on. */
function StatusHeading({ waiting = false, children }: { waiting?: boolean; children: ReactNode }) {
  return (
    <h2 id={STATUS_HEADING_ID} className={waiting ? 'draw-card__status draw-card__status--waiting' : 'draw-card__status'} tabIndex={-1}>
      {children}
    </h2>
  )
}

function Caption({ children }: { children: ReactNode }) {
  return <p className="draw-card__caption">{children}</p>
}

/** The round's settings, before its first batch. */
function RoundSetup({ round }: { round: RoundState }) {
  const batches = batchesIn(round)
  return (
    <dl className="draw-card__setup">
      <dt>Winners</dt>
      <dd>{round.winners}</dd>
      <dt>Batches</dt>
      <dd>
        {counted(batches, 'batch', 'batches')} of {round.batch_size}
      </dd>
      <dt>Reserves per batch</dt>
      <dd>{round.alternates}, for redraws</dd>
      <dt>Earlier winners</dt>
      <dd>{round.prior_winners === 'EXCLUDE' ? 'Left out' : 'Can win again'}</dd>
    </dl>
  )
}

/** Before the round's next batch is locked in; ``setAside`` is the batch voided in its place, to be
 * locked in again. Nothing names the random number yet. */
export function ReadyBody({ round, setAside, children }: { round: RoundState; setAside?: Batch; children: ReactNode }) {
  const n = nextBatchOf(round)
  const reason = setAside ? voidReasonText(setAside) : null
  return (
    <>
      <p className="draw-card__label">
        {nextBatchLine({ batch: n, winners: nextBatchWinners({ batchSize: round.batch_size, winners: round.winners, drawn: round.drawn }) })}
        {setAside && <Badge kind="aside" size="small" />}
      </p>
      <StatusHeading>{setAside ? `Ready to lock in batch ${n} again` : `Ready to draw batch ${n}`}</StatusHeading>
      <p className="draw-card__help">
        {setAside
          ? `Batch ${n} was set aside${reason ? `: ${reason}` : ''}. It stays on the public record. Locking it in again uses a new public random number, so its winners will be different.`
          : 'Lock it in first. From then on, the winners depend only on a public random number that doesn’t exist yet.'}
      </p>
      {round.batches.length === 0 && <RoundSetup round={round} />}
      {children}
      <Caption>{bowlCaption(null)}</Caption>
    </>
  )
}

/** A later round, before the one being drawn is finished. */
export function BlockedBody({ round, current }: { round: RoundState; current: RoundState }) {
  return (
    <>
      <p className="draw-card__label">Not started</p>
      <StatusHeading>
        Round {round.number} starts after Round {round.number - 1}
      </StatusHeading>
      <p className="draw-card__help">
        Draw round {current.number} first: rounds are drawn in order. You can change this round until its first batch
        is locked in.
      </p>
      <RoundSetup round={round} />
    </>
  )
}

/** Locked in, waiting for the public random number; ``again`` when it was locked in afresh after a
 * late random number (screen 4.6). */
export function WaitingBody({
  batch,
  lockedAt,
  again,
  children,
}: {
  batch: Batch
  lockedAt?: number
  again: boolean
  children: ReactNode
}) {
  const reducedMotion = useReducedMotion()
  const locked = `locked in${again ? ' again' : ''}`
  return (
    <>
      <p className="draw-card__label">
        <LockIcon />
        Batch {batch.batch} · {lockedAt ? `${locked} at ${TIME_OF_DAY.format(lockedAt)}` : locked}
      </p>
      <StatusHeading waiting>{waitingLine(batch.beacon_round)}</StatusHeading>
      <TimeLeft revealAt={Date.parse(batch.reveal_at)}>{(secondsLeft) => <Countdown secondsLeft={secondsLeft} size="panel" />}</TimeLeft>
      <p className="draw-card__help">
        The winners now depend only on this number. drand publishes it in a few seconds, and everyone sees the result at
        the same time.
      </p>
      {children}
      <Caption>
        {reducedMotion
          ? 'Waiting for the number. The bowl doesn’t choose anyone.'
          : 'The bowl shakes while the number doesn’t exist yet. It doesn’t choose anyone.'}
      </Caption>
    </>
  )
}

/** A drawn batch: its winners in the locked-in order, each lifting into its row. While the
 * presenter window has more to show, Next there moves it on. */
export function ResultBody({
  eventId,
  batch,
  draw,
  reservesLeft,
  held,
  presenter,
  onPresenterNext,
  onRedraw,
  children,
}: {
  eventId: string
  batch: Batch
  draw: BatchBowl
  /** How many more redraws the batch can take; ``null`` once it can't be redrawn at all. */
  reservesLeft: number | null
  /** Live view is off and the round isn't complete: the projector holds the winners. */
  held: boolean
  presenter: PresenterStatus | null
  onPresenterNext: () => void
  onRedraw: (entryId: string) => void
  children: ReactNode
}) {
  const more = presenter?.online === true && presenter.more
  const canRedraw = reservesLeft !== null && reservesLeft > 0
  const chains = useMemo(() => replacementChains(batch), [batch])
  return (
    <>
      <div className="draw-card__head">
        {/* The badge beside it says Drawn; the heading keeps the word for screen readers, as it
            takes focus on the reveal. */}
        <StatusHeading>
          Batch {batch.batch} <span className="visually-hidden">· drawn</span>
        </StatusHeading>
        <BatchStatusBadge status="drawn" redraws={batch.replacements.length} />
      </div>
      <p className="draw-card__meta">
        <span>
          Public random number (<code>{drandRound(batch.beacon_round)}</code>)
        </span>
        {reservesLeft !== null && (
          <span>{reservesLeft === 0 ? 'No reserves left' : `${counted(reservesLeft, 'reserve', 'reserves')} left`}</span>
        )}
      </p>
      <ol className="draw-card__winners">
        {batch.winners.map((winner, i) => (
          <WinnerRow
            key={winner.id}
            winner={winner}
            replaced={chains.get(winner.id) ?? NO_CHAIN}
            landed={draw.hasLanded(i)}
            ballRef={draw.refFor(i)}
            onRedraw={canRedraw ? onRedraw : undefined}
          />
        ))}
      </ol>
      {reservesLeft === 0 && (
        <p className="draw-card__note">
          Batch {batch.batch} has no reserves left, so no one can be redrawn. Void it to draw it again.
        </p>
      )}
      <div className="draw-card__foot">
        <WinnersDownload eventId={eventId} batch={batch} />
        <p className="draw-card__presenter">
          <ProjectorIcon />
          {presenterNote(batch, held, presenter)}
          {more && (
            <Button variant="secondary" size="small" onClick={onPresenterNext}>
              Next on projector
            </Button>
          )}
        </p>
      </div>
      {children}
      <Caption>{bowlCaption(batch.beacon_round)}</Caption>
    </>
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

/** The seconds left until ``revealAt`` (ms since the epoch), for ``children`` to show: it ticks
 * every second until then, re-rendering only itself. */
function TimeLeft({ revealAt, children }: { revealAt: number; children: (secondsLeft: number) => ReactNode }) {
  return children(useSecondsLeft(revealAt))
}

/** Every batch of the round, with what became of it, then the batches still to draw. ``onVoid`` is
 * set only while the newest batch can be voided: its row then ends with Void. */
export const BatchTable = memo(function BatchTable({
  eventId,
  round,
  onVoid,
}: {
  eventId: string
  round: RoundState
  onVoid?: () => void
}) {
  const { batches } = round
  const next = nextBatchOf(round)
  const toCome = Array.from({ length: Math.max(0, batchesIn(round) - next + 1) }, (_, i) => next + i)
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
              <th scope="col">Public random number</th>
              <th scope="col">Winners file</th>
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {batches.map((batch, i) => (
              // A voided batch and the one locked in again share a number. The list only ever grows
              // at the end (commit order), so its position is a stable key.
              <BatchRow
                key={i}
                eventId={eventId}
                batch={batch}
                again={lockedInAgain(batches, i)}
                relocked={relockedLater(batches, i)}
                onVoid={i === batches.length - 1 ? onVoid : undefined}
              />
            ))}
            {toCome.map((n) => (
              <tr key={`next-${n}`} className="batches__next">
                <td className="batches__batch">Batch {n}</td>
                <td data-label="Winners">–</td>
                <td className="batches__status">
                  <BatchStatusBadge status="next" />
                </td>
                <td data-label="Public random number">–</td>
                <td className="batches__file" />
                <td className="batches__act" />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
})

function BatchRow({
  eventId,
  batch,
  again,
  relocked,
  onVoid,
}: {
  eventId: string
  batch: Batch
  again: boolean
  relocked: boolean
  onVoid?: () => void
}) {
  const aside = batch.status === 'VOIDED'
  return (
    <tr className={aside ? 'batches__aside' : undefined}>
      <td className="batches__batch">
        Batch {batch.batch}
        {aside ? <span className="batches__tag"> (set aside)</span> : again && <span className="batches__tag"> (locked in again)</span>}
      </td>
      <td className="table__text" data-label="Winners">
        <BatchRowWinners batch={batch} relocked={relocked} />
      </td>
      <td className="batches__status">
        <BatchStatusBadge
          status={aside ? 'aside' : batch.status === 'COMMITTED' ? 'locked' : 'drawn'}
          redraws={batch.replacements.length}
        />
      </td>
      <td data-label="Public random number">
        <code className="batches__beacon">{drandRound(batch.beacon_round)}</code>
        {/* A voided batch keeps the round it was locked in to; its number was never used. */}
        {aside && <span className="batches__sub">Not used</span>}
        {batch.status === 'COMMITTED' && (
          <span className="batches__sub">
            <TimeLeft revealAt={Date.parse(batch.reveal_at)}>
              {(secondsLeft) => (secondsLeft > 0 ? `Published in ${clock(secondsLeft)}` : 'Arriving now…')}
            </TimeLeft>
          </span>
        )}
      </td>
      <td className="batches__file">
        <WinnersDownload eventId={eventId} batch={batch} />
      </td>
      <td className="batches__act">
        {onVoid && (
          <Button variant="danger-ghost" size="small" onClick={onVoid}>
            <VoidIcon />
            Void batch {batch.batch}
          </Button>
        )}
      </td>
    </tr>
  )
}

/** A drawn batch's winners, each after the entries redrawn from its place, with why; a set-aside
 * batch's entries struck through, with why it was set aside. */
function BatchRowWinners({ batch, relocked }: { batch: Batch; relocked: boolean }) {
  if (batch.status === 'COMMITTED') return '–'
  if (batch.status === 'VOIDED') {
    const reason = voidReasonText(batch)
    return (
      <>
        {batch.winners.length > 0 ? (
          <span className="batches__struck">
            {batch.winners.map((winner) => (
              <s key={winner.id}>{winner.id}</s>
            ))}
          </span>
        ) : (
          '–'
        )}
        <span className="batches__why">
          {reason ? `${reason}, so it was set aside` : 'Set aside'}
          {relocked ? ' and locked in again' : ''}. {batch.winners.length > 0 ? 'These entries didn’t win.' : 'No winners were shown.'}
        </span>
      </>
    )
  }
  const chains = replacementChains(batch)
  return (
    <>
      <BatchWinners winners={batch.winners.map((winner) => ({ id: winner.id, replaced: chains.get(winner.id) ?? NO_CHAIN }))} />
      {batch.replacements.map((r) => (
        <span key={r.entry.id} className="batches__why">
          {r.entry.id} redrawn: {r.reason}, so the next in locked-in order won.
        </span>
      ))}
    </>
  )
}

/** The batch's winners as CSV (replacements in place of the winners they replaced). A batch that
 * isn't revealed, or was voided, has no winners to download: a dash in the table's column, and
 * nothing in a phone's stacked row, which has no column heading to explain it. */
function WinnersDownload({ eventId, batch }: { eventId: string; batch: Batch }) {
  if (batch.status !== 'REVEALED') return <span className="batches__nofile">–</span>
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

/** Whether ``batches[i]`` reuses the number of a voided batch before it (as the public record says,
 * "locked in again"). */
function lockedInAgain(batches: Batch[], i: number): boolean {
  const batch = batches[i]
  return batches.slice(0, i).some((before) => before.batch === batch.batch && before.status === 'VOIDED')
}

/** Whether the voided ``batches[i]`` was locked in again after it. */
function relockedLater(batches: Batch[], i: number): boolean {
  const batch = batches[i]
  return batch.status === 'VOIDED' && batches.slice(i + 1).some((after) => after.batch === batch.batch)
}
