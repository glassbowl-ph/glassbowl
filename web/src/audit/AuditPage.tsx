import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router'

import { InfoIcon, VoidIcon } from '../components/icons'
import { Symbol } from '../components/Logo'
import { Skeleton } from '../components/PageStatus'
import { Button } from '../components/ui/Button'
import { Badge } from '../components/ui/Badge'
import { shortHash } from '../components/ui/shortHash'
import { formatDay } from '../lib/dates'
import { useNow } from '../lib/time'
import { beaconUrl } from '../public/drand'
import { PublicError, type PublicEvent, type PublicResult, publicEvent } from '../public/publicApi'
import { usePublicState } from '../public/usePublicState'
import { ThemeToggle } from '../theme/ThemeToggle'
import { EntryList } from './EntryList'
import {
  type EventRecord,
  formatBeacon,
  isDue,
  type RoundRecord,
  type Row,
  recordOf,
  replacedBefore,
  roundSummary,
  voidWords,
  waitingWords,
} from './record'
import { changedSince, stillChecked } from './checked'
import { CheckPanel } from './CheckPanel'
import { type CheckState, useCheck } from './useCheck'
import type { BatchCheck } from './verify'
import './audit.css'
import { PageMain } from '../components/PageMain'

/** The public audit page (issue #22, boards 6.1–6.2): every round, batch, commitment, random
 * number, winner, redraw and void of an event, for anyone, phones first. It polls the public
 * version and loads the immutable results it points to, so a crowd costs the server almost
 * nothing; it updates after every batch, and stops asking after a long quiet spell until someone
 * uses the page. IDs and fingerprints only, never names. */
export function AuditPage() {
  const { eventId = '' } = useParams()
  // A new event starts from scratch: no check, details or results carried over from the last one.
  return <AuditEvent key={eventId} eventId={eventId} />
}

function AuditEvent({ eventId }: { eventId: string }) {
  const live = usePublicState(eventId, { every: true, sleeps: true })
  const [about, setAbout] = useState<PublicEvent | null>(null)
  const [missing, setMissing] = useState(false)

  // The details are asked for again until the list is locked in: after a failed load, when the
  // connection comes back, and when the record moves (the list may have been locked in since).
  const version = live.index?.version ?? null
  const settled = about?.entries != null
  const { online } = live
  useEffect(() => {
    if (settled || !online) return
    let current = true
    publicEvent(eventId, { fresh: version !== null })
      .then((found) => current && setAbout(found))
      .catch((error: unknown) => {
        // Anything but a 404 leaves the details as they were, until the next try.
        if (current && error instanceof PublicError && error.status === 404) setMissing(true)
      })
    return () => {
      current = false
    }
  }, [eventId, version, settled, online])

  const record = useMemo(() => (live.index ? recordOf(live.index, live.results) : null), [live.index, live.results])
  const rows = record?.rounds.flatMap((round) => round.rows) ?? []
  const now = useNow(rows.some((row) => row.status === 'COMMITTED')) + live.skew
  // Ask often only while a batch is about to be revealed: one held until its round ends, or
  // locked in and left, would otherwise keep every open phone polling the server for hours.
  const due = rows.some((row) => isDue(row, now))
  const { setFast } = live
  useEffect(() => setFast(due), [due, setFast])

  // The results the page shows, by place in the index (a gap where one isn't loaded yet): the
  // check compares each with the bundle's batch in the same place.
  const { index, results } = live
  const published = useCallback(
    (): (PublicResult | undefined)[] => (index ? index.batches.map((b) => results[b.result]) : []),
    [index, results],
  )
  const check = useCheck(eventId, published)

  return (
    <div className="audit">
      <header className="audit-top">
        <span className="audit-top__place">
          <Symbol size={24} />
          <span className="audit-top__word">glassbowl</span>
          {about && (
            <>
              <span className="audit-top__slash" aria-hidden="true">
                /
              </span>
              <span className="audit-top__event">{about.name}</span>
            </>
          )}
        </span>
        <ThemeToggle />
      </header>
      <PageMain className="audit__content">
        {live.missing || missing ? (
          <p className="lead">There’s no public record at this address. Check the link or scan the code again.</p>
        ) : !live.online && record === null ? (
          <RecordUnavailable />
        ) : (
          <Record
            eventId={eventId}
            about={about}
            record={record}
            online={live.online}
            asleep={live.asleep}
            now={now}
            check={check.state}
            onCheck={() => void check.start()}
          />
        )}
      </PageMain>
    </div>
  )
}

function Record({ eventId, about, record, online, asleep, now, check, onCheck }: {
  eventId: string
  about: PublicEvent | null
  record: EventRecord | null
  online: boolean
  asleep: boolean
  now: number
  check: CheckState
  onCheck: () => void
}) {
  const facts = [
    about?.date ? formatDay(about.date) : null,
    about?.organiser ? `run by ${about.organiser}` : null,
    about?.entries ? `${about.entries.count.toLocaleString('en-US')} entries` : null,
    record ? (record.rounds.length === 1 ? '1 round' : `${record.rounds.length} rounds`) : null,
    'updated after every batch',
  ].filter(Boolean)
  const allRows = (record?.rounds.flatMap((round) => round.rows) ?? []).toSorted((a, b) => a.index - b.index)
  const checks = check.phase === 'done' ? check.verdict.batches : null
  const drawn = record?.rounds.filter((round) => round.rows.length > 0) ?? []
  const later = record?.rounds.filter((round) => round.rows.length === 0) ?? []

  return (
    <>
      <div className="audit-head">
        <p className="audit-eyebrow">Public record</p>
        <h1 className="audit-title">{about?.name ?? 'Raffle record'}</h1>
        <p className="audit-facts">{facts.join(' · ')}</p>
      </div>
      {/* Always in the page, so screen readers announce what appears in it. */}
      <div role="status" className="audit-status">
        {!online && (
          <p className="alert">
            Glassbowl can’t be reached right now. This is the record as last loaded; it updates when the connection is back.
          </p>
        )}
        {online && asleep && (
          <p className="muted">Nothing has happened for a while, so updates are paused. Tap the page to check for new draws.</p>
        )}
      </div>
      {record && <Stats record={record} />}
      <div className="callout audit-statement">
        <InfoIcon />
        <div>
          <p className="callout__strong">Who decides disqualifications</p>
          <p>
            The organiser decides who is disqualified, for example someone who isn’t there when called. Glassbowl doesn’t.
            Every redraw and set-aside batch is listed below with its reason, and a replacement is always the next in the locked-in
            order, so nobody picks it.
          </p>
        </div>
      </div>
      <CheckPanel
        eventId={eventId}
        eventName={about?.name ?? 'this raffle'}
        rows={allRows}
        state={check}
        stale={check.phase === 'done' && changedSince(allRows, check.verdict.batches)}
        onStart={onCheck}
        onFindId={findId}
      />
      {record === null && <RecordLoading />}
      {drawn.map((round) => (
        <RoundSection
          key={round.round.round}
          record={round}
          first={round.round.round === record?.rounds[0]?.round.round}
          now={now}
          checks={checks}
        />
      ))}
      {later.map((round) => (
        <p key={round.round.round} className="muted">
          Round {round.round.round}
          {round.round.prize && ` · ${round.round.prize}`} — not drawn yet.
        </p>
      ))}
      {about && <EntryList eventId={eventId} entries={about.entries} timeZone={about.timeZone} record={record} />}
    </>
  )
}

/** Board 6.6: the record never loaded. It is safe and unchanged, so say so; one way on. */
function RecordUnavailable() {
  return (
    <>
      <div className="audit-head">
        <p className="audit-eyebrow">Public record</p>
        <h1 className="audit-title">Event record</h1>
      </div>
      <section className="error-page__panel" role="alert" aria-label="We couldn’t load this record right now">
        <h2 className="heading-3">We couldn’t load this record right now</h2>
        <p className="muted">
          The record is stored safely and never changes. Try again in a moment. If it keeps failing, ask the organiser for the
          record file.
        </p>
        <div className="error-page__action">
          <Button variant="secondary" onClick={() => window.location.reload()}>
            Try again
          </Button>
        </div>
      </section>
    </>
  )
}

/** Board 6.5: placeholders for the numbers and a round while the record loads. */
function RecordLoading() {
  return (
    <div className="audit-loading" aria-busy="true" aria-label="Loading the record">
      <div className="audit-loading__stats">
        {[0, 1, 2, 3].map((stat) => (
          <Skeleton key={stat} width="100%" height={88} />
        ))}
      </div>
      <Skeleton width={280} height={28} />
      <Skeleton width={360} height={16} />
      <Skeleton width="100%" height={180} />
    </div>
  )
}

/** "Find your ID" from the check's result: to the search field, ready to type. */
function findId() {
  const field = document.getElementById('find-id')
  field?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }) // not in every test DOM
  field?.focus({ preventScroll: true })
}

function Stats({ record }: { record: EventRecord }) {
  const { batches, winners, redraws, voids } = record.stats
  return (
    <dl className="audit-stats">
      <div className="audit-stat">
        <dt>{batches === 1 ? 'batch drawn' : 'batches drawn'}</dt>
        <dd>{batches}</dd>
      </div>
      <div className="audit-stat">
        <dt>{winners === 1 ? 'winner' : 'winners'}</dt>
        <dd>{winners}</dd>
      </div>
      <div className="audit-stat">
        <dt>{redraws === 1 ? 'redraw, with its reason' : 'redraws, with their reasons'}</dt>
        <dd>{redraws}</dd>
      </div>
      <div className={voids > 0 ? 'audit-stat audit-stat--void' : 'audit-stat'}>
        <dt>{voids === 1 ? 'set-aside batch' : 'set-aside batches'}</dt>
        <dd>
          {voids > 0 && <VoidIcon size={24} />}
          {voids}
        </dd>
      </div>
    </dl>
  )
}

const short = (text: string) => (text.length > 24 ? `${text.slice(0, 23).trimEnd()}…` : text)

function RoundSection({ record, first, now, checks }: {
  record: RoundRecord
  first: boolean
  now: number
  /** The last check's result per batch, by index; ``null`` before one has run. */
  checks: BatchCheck[] | null
}) {
  const { round, rows } = record
  const title = round.prize ? `Round ${round.round} · ${round.prize}` : `Round ${round.round}`
  const notes = rows.flatMap((row) => notesOf(row))
  return (
    <section className="audit-round" aria-labelledby={`round-${round.round}`}>
      <div>
        <h2 id={`round-${round.round}`} className="audit-round__title">
          {title}
        </h2>
        <p className="muted">{roundSummary(record, first)}</p>
      </div>
      <div className="table audit-table">
        {/* The roles are spelled out: on phones the rows are restyled as cards (display: block),
            and Safari then drops the table from what VoiceOver reads. */}
        <table role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">Batch</th>
              <th role="columnheader" scope="col">Locked in (commitment)</th>
              <th role="columnheader" scope="col">Random number (drand)</th>
              <th role="columnheader" scope="col">Winners</th>
              <th role="columnheader" scope="col">Status</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {rows.map((row, i) => (
              <tr role="row" key={i} className={row.status === 'VOIDED' ? 'audit-row--void' : undefined}>
                <td role="cell" data-label="Batch">Batch {row.batch}</td>
                <td role="cell" data-label="Locked in" className="audit-mono">
                  <span title={row.commitmentHash}>sha256 {shortHash(row.commitmentHash, 4, 4)}</span>
                </td>
                <td role="cell" data-label="Random number" className="audit-mono">
                  <Beacon row={row} />
                </td>
                <td role="cell" data-label="Winners" className="table__text">
                  <Winners row={row} />
                </td>
                <td role="cell" data-label="Status">
                  <Status row={row} now={now} round={record} check={checks?.[row.index]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {notes.length > 0 && (
        <ul className="audit-notes">
          {notes.map((note, i) => (
            <li key={i} className={note.void ? 'audit-notes__void' : undefined}>
              {note.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** The drand round, linked to drand's own copy of its randomness once the batch is revealed; plain
 * and muted before that: while drand has nothing to show yet, and while a drawn batch is held until
 * its round ends, where a link would give the result away. One element, so it stays a single item
 * of the phone card's grid. */
function Beacon({ row }: { row: Row }) {
  const label = `quicknet #${formatBeacon(row.beaconRound)}`
  if (row.revealed) {
    return (
      <a href={beaconUrl(row.beaconRound)} target="_blank" rel="noreferrer" title="drand’s own record of this random number">
        {label}
        <span aria-hidden="true"> ↗</span>
      </a>
    )
  }
  if (row.status === 'COMMITTED') return <span className="muted">{label}</span>
  return (
    <span>
      {label}
      {row.status === 'VOIDED' && <span className="muted"> · not used</span>}
    </span>
  )
}

/** Each winner, after the entries redrawn before it in that place: "GB-0001 → GB-0005 → GB-0007". */
function Winners({ row }: { row: Row }) {
  if (row.winners.length === 0) return <span className="muted">—</span>
  return (
    <span>
      {row.winners.map((id, i) => (
        <Fragment key={id}>
          {i > 0 && ', '}
          <span className="audit-winner">
            {replacedBefore(row, id).map((earlier) => (
              <Fragment key={earlier}>
                <s>{earlier}</s>
                <span className="visually-hidden"> replaced by </span>
                <span aria-hidden="true"> → </span>
              </Fragment>
            ))}
            {id}
          </span>
        </Fragment>
      ))}
    </span>
  )
}

function Status({ row, now, round, check }: {
  row: Row
  now: number
  round: RoundRecord
  check: BatchCheck | undefined
}) {
  if (check?.state === 'mismatch' && check.commitmentHash === row.commitmentHash) return <Badge kind="void">Doesn’t match</Badge>
  if (row.status === 'VOIDED') return <Badge kind="void">Void · {short(voidWords(row.voidReason).text)}</Badge>
  if (row.status === 'COMMITTED') return <Badge kind="pending">{waitingWords(row, round.round, now)}</Badge>
  const redraws = row.replacements
  // "Checked" only once this device has re-run the batch, redraws included (their reasons are
  // in the notes below the table); until then it's just drawn.
  if (stillChecked(row, check)) {
    if (redraws.length === 0) return <Badge kind="verified">Checked</Badge>
    return (
      <Badge kind="verified">
        Checked · {redraws.length} {redraws.length === 1 ? 'redraw' : 'redraws'}
      </Badge>
    )
  }
  if (redraws.length > 1) return <Badge kind="redraw">{redraws.length} redraws · reasons below</Badge>
  if (redraws.length === 1) return <Badge kind="redraw">Redraw · {short(redraws[0].reason)}</Badge>
  return <Badge kind="neutral">Drawn</Badge>
}

/** The reasons under a round's table: each redraw and void, in plain words. */
function notesOf(row: Row): { text: string; void: boolean }[] {
  const notes = row.replacements.map((r) => ({
    text: `Batch ${row.batch} · Redraw: ${r.entryId} was replaced (the organiser’s reason: “${r.reason}”). ${r.replacedBy} was the next in the locked-in order.`,
    void: false,
  }))
  if (row.status === 'VOIDED') {
    const why = voidWords(row.voidReason)
    const reason = why.by === 'owner' ? `the owner’s reason: “${why.text}”` : `${why.text}, so Glassbowl set it aside`
    const kept = row.winners.length > 0 ? ' Its winners stay listed above but don’t count.' : ' Nothing was drawn.'
    const again = row.lockedInAgain ? ` Batch ${row.batch} was locked in again, with a new random number.` : ''
    notes.push({ text: `Batch ${row.batch} · Set aside (${reason}).${kept}${again}`, void: true })
  }
  return notes
}
