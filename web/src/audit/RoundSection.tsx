import { type ReactNode, useCallback, useLayoutEffect, useState } from 'react'
import { Link } from 'react-router'

import { Bowl } from '../components/bowl/Bowl'
import { useBatchBowl } from '../components/bowl/useBatchBowl'
import { WinnerBall } from '../components/bowl/WinnerBall'
import { BatchStatusBadge } from '../components/draw/BatchStatusBadge'
import { BatchWinners } from '../components/draw/BatchWinners'
import { Countdown } from '../components/draw/Countdown'
import { bowlCaption, COMMITMENT_NAME, drandRound, numberInLine, publicRandomNumber, shortCommitment } from '../components/draw/words'
import { LockIcon, RedrawIcon, VoidIcon } from '../components/icons'
import { NumberBall } from '../components/public/NumberBall'
import { HOW_IT_WORKS } from '../components/public/sections'
import { Badge } from '../components/ui/Badge'
import { ProgressPips } from '../components/ui/ProgressPips'
import { TicketStub } from '../components/ui/TicketStub'
import { counted, plural } from '../lib/counts'
import { useNow } from '../lib/time'
import { beaconUrl, roundTime } from '../public/drand'
import type { PublicRound } from '../public/publicApi'
import { stillChecked } from './checked'
import {
  batchAnchor,
  displayStatus,
  pipsLabel,
  pipsOf,
  publishesAtOnce,
  type RoundRecord,
  type Row,
  replacedBefore,
  roundSummary,
  voidWords,
  waitingWords,
} from './record'
import type { BatchCheck } from './verify'

/** A round of the record: its heading, rules and labelled pips, a ticket per batch (set-aside ones
 * included, tagged so a batch and the one locked in in its place aren't both just "Batch 3"), then
 * the reasons for any redraw or set-aside batch. */
export function RoundSection({ record, isFirst, first, skew, checks, isLive, pool, closed, released }: {
  record: RoundRecord
  /** The first round drawn: under its subtitle, a line says how the batches are drawn (as audit.html
   * has it, however many rounds there are). */
  isFirst: boolean
  /** The event's first round: all entries could win. */
  first: boolean
  /** How far the server's clock is ahead of this one, for the live rows' countdowns. */
  skew: number
  /** The last check's result per batch, by index; ``null`` before one has run. */
  checks: BatchCheck[] | null
  /** Whether a batch is shown live, in place: locked in and waiting, or seen waiting on this page. */
  isLive: (row: Row) => boolean
  /** How many entries the bowl holds when a batch's commitment doesn't say. */
  pool: number
  /** The event has no owner any more, so a round part drawn stops there. */
  closed: boolean
  /** The event's closure is on the record, so no round holds its batches back any more. */
  released: boolean
}) {
  const { round, rows } = record
  const title = round.prize ? `Round ${round.round} · ${round.prize}` : `Round ${round.round}`
  // The live rows that have their winners but not yet every ball landed: locked in, as their badge says.
  const [drawing, setDrawing] = useState<ReadonlySet<number>>(new Set())
  const markDrawing = useCallback((index: number, now: boolean) => {
    setDrawing((was) => {
      if (was.has(index) === now) return was
      const next = new Set(was)
      if (now) next.add(index)
      else next.delete(index)
      return next
    })
  }, [])
  const notes = rows.flatMap((row) => notesOf(row))
  return (
    <section className="audit-round" aria-labelledby={`round-${round.round}`}>
      <div className="audit-round__head">
        <div>
          <h2 id={`round-${round.round}`} className="heading-1 audit-section-title">
            {title}
          </h2>
          <p className="audit-round__summary">{roundSummary(record, { first, closed, released })}</p>
        </div>
        <ProgressPips pips={pipsOf(rows, checks, drawing)} label={pipsLabel(rows, drawing)} />
      </div>
      {isFirst && (
        <p className="audit-more">
          Each batch is locked in first, then drawn from a public random number that didn’t exist yet.{' '}
          <Link to={HOW_IT_WORKS}>How this works</Link>
        </p>
      )}
      <ol className="audit-batches">
        {rows.map((row) =>
          isLive(row) ? (
            <LiveBatchRow
              key={row.index}
              row={row}
              round={round}
              released={released}
              skew={skew}
              check={checks?.[row.index]}
              pool={pool}
              onDrawing={markDrawing}
            />
          ) : (
            <BatchRow key={row.index} row={row} check={checks?.[row.index]} />
          ),
        )}
      </ol>
      {notes.length > 0 && (
        <ul className="audit-notes">
          {notes.map((note, i) => (
            <li key={i}>
              {note.void ? <VoidIcon /> : <RedrawIcon />}
              <span>{note.text}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** What a live row adds to its ticket. */
type LiveParts = {
  /** Each winner's ball (the bowl's target), and whether it has landed. */
  ball: (index: number) => ReactNode
  landed: (index: number) => boolean
  /** The expanded part: the bowl and its countdown. */
  panel: ReactNode
  /** Revealed but with winners still to land: not "Drawn" until the last one has. */
  drawing: boolean
}

/** One batch as a ticket: the stub with its number, then when it was locked in, its public random
 * number, its winners and its status. */
function BatchRow({ row, check, live }: { row: Row; check: BatchCheck | undefined; live?: LiveParts }) {
  const status = displayStatus(row, check)
  const drawing = live?.drawing ?? false
  const classes = ['audit-batch', `audit-batch--${status}`, live && 'audit-batch--live'].filter(Boolean).join(' ')
  return (
    <TicketStub
      as="li"
      stubAt="start"
      decorativeStub
      tone={live ? 'primary' : 'plain'}
      className={classes}
      stub={
        <>
          <span className="audit-batch__k">Batch</span>
          <NumberBall n={row.batch} size="medium" className="audit-batch__n" />
        </>
      }
    >
      <h3 id={batchAnchor(row)} className={row.tag ? 'heading-3 audit-batch__tag' : 'visually-hidden'}>
        {row.tag ?? `Batch ${row.batch}`}
      </h3>
      {row.status === 'VOIDED' && <p className="audit-batch__why">{asideWhy(row)}</p>}
      <dl className="audit-batch__fields">
        <div>
          <dt>
            <abbr title="The commitment: a hash of the batch’s settings, published before its random number existed, so nobody could change them afterwards">
              {COMMITMENT_NAME}
            </abbr>
          </dt>
          <dd className="audit-batch__mono">
            <span title={`Commitment (sha256): ${row.commitmentHash}`}>{shortCommitment(row.commitmentHash)}</span>
          </dd>
        </div>
        <div>
          <dt>Public random number</dt>
          <dd className="audit-batch__mono">
            <Beacon row={row} />
          </dd>
        </div>
        <div className="audit-batch__winners">
          <dt>Winners</dt>
          <dd>
            <Winners row={row} ball={live?.ball} landed={live?.landed} />
          </dd>
        </div>
      </dl>
      <div className="audit-batch__status">
        {drawing ? (
          <BatchStatusBadge status="locked" detail="drawing" />
        ) : (
          <BatchStatusBadge status={status} redraws={row.replacements.length} />
        )}
        {!drawing && row.status === 'REVEALED' && stillChecked(row, check) && (
          <Badge kind="verified" size="small">
            Checked
          </Badge>
        )}
      </div>
      {live?.panel}
    </TicketStub>
  )
}

/** "Set aside: its public random number didn’t arrive in time, so the batch was locked in again
 * with a new one. Nothing was drawn from it, …": why, and what it means for the people in it. */
function asideWhy(row: Row): string {
  const why = voidWords(row.voidReason)
  const after = row.lockedInAgain ? 'so the batch was locked in again with a new one' : 'so the batch wasn’t used'
  const first = why.by === 'owner' ? `Set aside by the organiser: “${why.text}”.` : `Set aside: ${why.text}, ${after}.`
  return row.winners.length > 0
    ? `${first} Its winners are listed but don’t count.`
    : `${first} Nothing was drawn from it, and nobody won or lost a place.`
}

/** The drand round, linked to drand's own copy of its randomness once the batch is revealed; plain
 * before that (drand has nothing to show yet, or a batch is held until its round ends, where a link
 * would give the result away). */
function Beacon({ row }: { row: Row }) {
  const label = drandRound(row.beaconRound)
  if (row.revealed) {
    return (
      <a href={beaconUrl(row.beaconRound)} target="_blank" rel="noreferrer" title="drand’s own record of this public random number">
        {label}
        <span aria-hidden="true"> ↗</span>
      </a>
    )
  }
  return (
    <>
      <span className={row.status === 'COMMITTED' ? 'muted' : undefined}>{label}</span>
      <span className="muted audit-batch__beacon-note">{row.status === 'COMMITTED' ? 'not out yet' : 'not used'}</span>
    </>
  )
}

/** The winners in committed order, each after the entries redrawn before it in that place. Gold only
 * for winners that count: a set-aside batch's are plain. A batch waiting for its number shows empty
 * places. */
function Winners({ row, ball, landed }: { row: Row; ball?: LiveParts['ball']; landed?: LiveParts['landed'] }) {
  if (row.status === 'COMMITTED') {
    return (
      <ul className="batch-winners batch-winners--chips" aria-label={`${counted(row.batchSize, 'winner', 'winners')} to come`}>
        {Array.from({ length: row.batchSize }, (_, i) => (
          <li key={i} className="batch-winners__place batch-winners__place--waiting">
            <WinnerBall landed={false} size="small" />
          </li>
        ))}
      </ul>
    )
  }
  if (row.winners.length === 0) return <span className="muted">None: nothing was drawn</span>
  const winners = row.winners.map((id) => ({ id, replaced: replacedBefore(row, id) }))
  if (row.status === 'VOIDED') return <BatchWinners winners={winners} />
  return (
    <BatchWinners
      winners={winners}
      ball={ball ?? (() => <WinnerBall landed size="small" />)}
      landed={landed}
    />
  )
}

/** A batch shown live, in place on its own row (review M4): the bowl shakes while it waits for its
 * public random number, a big countdown beside it, then its winners lift into the row's places. */
function LiveBatchRow({ row, round, released, skew, check, pool, onDrawing }: {
  row: Row
  round: PublicRound
  /** The event's closure is on the record: a live-off round's batch isn't held. */
  released: boolean
  skew: number
  check: BatchCheck | undefined
  pool: number
  /** Tells the round whether this batch is still being drawn, for its pips. */
  onDrawing: (index: number, drawing: boolean) => void
}) {
  // Only a live row ticks, and only while it waits: the rest of the page stays still.
  const now = useNow(row.status === 'COMMITTED') + skew
  const due = now >= roundTime(row.beaconRound)
  const batch = useBatchBowl({
    drawKey: row.commitmentHash,
    status: row.status,
    due,
    pool: row.poolSize ?? pool,
    winners: row.winners,
    replay: false,
  })
  const drawing = row.status === 'REVEALED' && batch.landed < row.winners.length
  // Before paint, so the pips never show the batch as drawn for a frame.
  useLayoutEffect(() => {
    onDrawing(row.index, drawing)
    return () => onDrawing(row.index, false)
  }, [onDrawing, row.index, drawing])
  return (
    <BatchRow
      row={row}
      check={check}
      live={{
        ball: (index) => <WinnerBall ref={batch.refFor(index)} landed={batch.hasLanded(index)} size="small" />,
        landed: batch.hasLanded,
        drawing,
        panel: (
          <div className="audit-live">
            <figure className="audit-live__figure">
              <Bowl size="panel" className="audit-live__bowl" {...batch.bowl} />
              <figcaption className="audit-live__caption">{bowlCaption(row.beaconRound)}</figcaption>
            </figure>
            <LiveWords row={row} round={round} released={released} now={now} landed={batch.landed} />
          </div>
        ),
      }}
    />
  )
}

function LiveWords({ row, round, released, now, landed }: { row: Row; round: PublicRound; released: boolean; now: number; landed: number }) {
  const due = now >= roundTime(row.beaconRound)
  const held = row.status === 'COMMITTED' && due && !publishesAtOnce(round, released)
  const label =
    row.status === 'COMMITTED' ? waitingWords(row, round, now, released) : `Round ${row.round} · Batch ${row.batch} · ${landed < row.winners.length ? 'drawing' : 'drawn'}`
  return (
    <div className="audit-live__body">
      <p className="audit-live__label" aria-live="polite">
        {row.status === 'COMMITTED' && <LockIcon size={15} />}
        {label}
      </p>
      {row.status === 'COMMITTED' && !held && (
        <>
          <Countdown secondsLeft={(roundTime(row.beaconRound) - now) / 1000} size="panel" />
          <p>
            Locked in before its {publicRandomNumber(row.beaconRound)} existed. drand publishes a public random number every 3 seconds;
            this batch’s {counted(row.batchSize, 'winner appears', 'winners appear')} on this row the moment it arrives.
          </p>
        </>
      )}
      {held && <p>Its winners are published when Round {row.round} ends.</p>}
      {row.status === 'REVEALED' && (
        <>
          <p className="audit-live__heading">{numberInLine(row.beaconRound)}</p>
          <p>
            {landed < row.winners.length
              ? 'Its winners, in locked-in order:'
              : `${row.winners.join(', ')} ${plural(row.winners.length, 'won', 'won, in locked-in order')}.`}
          </p>
        </>
      )}
    </div>
  )
}

/** The reasons under a round's batches: each redraw and set-aside batch, in plain words. */
function notesOf(row: Row): { text: string; void: boolean }[] {
  const notes = row.replacements.map((r) => ({
    text: `Batch ${row.batch} · Redraw: ${r.entryId} was replaced (the organiser’s reason: “${r.reason}”). ${r.replacedBy} was the next in the locked-in order.`,
    void: false,
  }))
  if (row.status === 'VOIDED') {
    const why = voidWords(row.voidReason)
    const reason = why.by === 'owner' ? `the organiser’s reason: “${why.text}”` : `${why.text} (${drandRound(row.beaconRound)})`
    const kept = row.winners.length > 0 ? ' Its winners stay listed above but don’t count.' : ' Nothing was drawn from it.'
    const again = row.lockedInAgain ? ' It was locked in again, with a new public random number.' : ''
    notes.push({ text: `Batch ${row.batch} · Set aside: ${reason}.${kept}${again}`, void: true })
  }
  return notes
}
