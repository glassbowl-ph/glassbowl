import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'

import { InfoIcon } from '../components/icons'
import { Symbol } from '../components/Logo'
import { PageMain } from '../components/PageMain'
import { ErrorPage, type PageLink, Skeleton } from '../components/PageStatus'
import { RecordLinkForm } from '../components/public/RecordLinkForm'
import { CHECK_A_DRAW } from '../components/public/sections'
import { Button } from '../components/ui/Button'
import { formatDay } from '../lib/dates'
import { useNow } from '../lib/time'
import { PublicError, type PublicEvent, type PublicResult, publicEvent } from '../public/publicApi'
import { usePublicState } from '../public/usePublicState'
import { ThemeToggle } from '../theme/ThemeToggle'
import { changedSince } from './checked'
import { CheckPanel } from './CheckPanel'
import { EntryList } from './EntryList'
import { batchAnchor, type EventRecord, isDue, type Row, recordOf } from './record'
import { RoundSection } from './RoundSection'
import { TicketCheck } from './TicketCheck'
import { type CheckState, useCheck } from './useCheck'
import { useEntries } from './useEntries'
import './audit.css'

/** Where "How this works" leads, from the top bar and over the rounds (review m10). */
const HOW_IT_WORKS = '/how-it-works'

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
  const lost = live.missing || missing || (!live.online && record === null)

  return (
    <div className="audit">
      <header className="audit-top">
        <div className="audit-top__inner">
          <Link to="/" className="audit-top__place" aria-label="Glassbowl home">
            <Symbol size={24} />
            <span className="audit-top__word">glassbowl</span>
          </Link>
          {about && !lost && (
            <>
              <span className="audit-top__slash" aria-hidden="true">
                /
              </span>
              <span className="audit-top__event">{about.name}</span>
            </>
          )}
          <Link to={HOW_IT_WORKS} className="audit-top__how">
            <InfoIcon size={16} />
            How this works
          </Link>
          <ThemeToggle />
        </div>
      </header>
      <PageMain className="audit__content">
        {live.missing || missing ? (
          <RecordMissing />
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
  const entries = useEntries(eventId)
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
  const isLive = useLiveRows(allRows)
  const waiting = allRows.find((row) => row.status === 'COMMITTED')
  const example = allRows.find((row) => row.status === 'REVEALED' && row.winners.length > 0)?.winners[0] ?? null

  return (
    <>
      <div className="audit-head">
        <p className="page-eyebrow">Public record</p>
        <h1 className="audit-title">{about?.name ?? 'Raffle record'}</h1>
        <p className="audit-facts">{facts.join(' · ')}</p>
        {waiting && (
          <a className="audit-jump" href={`#${batchAnchor(waiting)}`}>
            <span className="audit-jump__dot" aria-hidden="true" />
            Live · Round {waiting.round} · Batch {waiting.batch} is locked in
          </a>
        )}
      </div>
      {about?.entries && <TicketCheck record={record} example={example} load={entries.load} />}
      {/* Always in the page, so screen readers announce what appears in it. */}
      <div role="status" className="audit-status">
        {!online && (
          <p className="alert">
            Glassbowl can’t be reached right now. This is the record as last loaded; it updates when the connection is back.
          </p>
        )}
        {online && asleep && (
          <p className="audit-status__note">Nothing has happened for a while, so updates are paused. Tap the page to check for new draws.</p>
        )}
      </div>
      {record && <Stats record={record} />}
      <div className="callout audit-statement">
        <span className="audit-statement__icon">
          <InfoIcon />
        </span>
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
      {drawn.map((round, i) => (
        <RoundSection
          key={round.round.round}
          record={round}
          // Under the first round's subtitle, as audit.html has it, however many rounds there are.
          intro={
            i === 0 && (
              <p className="audit-more">
                Each batch is locked in first, then drawn from a public random number that didn’t exist yet.{' '}
                <Link to={HOW_IT_WORKS}>How this works</Link>
              </p>
            )
          }
          first={round.round.round === record?.rounds[0]?.round.round}
          now={now}
          checks={checks}
          isLive={isLive}
          pool={about?.entries?.count ?? 0}
        />
      ))}
      {later.map((round) => (
        <p key={round.round.round} className="audit-later">
          Round {round.round.round}
          {round.round.prize && ` · ${round.round.prize}`} · {round.round.winners === 1 ? '1 winner' : `${round.round.winners} winners`} · not
          drawn yet
        </p>
      ))}
      {about && (
        <EntryList
          eventId={eventId}
          entries={about.entries}
          timeZone={about.timeZone}
          record={record}
          load={entries.load}
          loaded={entries.loaded}
        />
      )}
    </>
  )
}

/** The batches shown live, in place: each one locked in and waiting, and each this page saw waiting
 * (so its winners lift into its row once revealed, and it stays open after). A record opened after a
 * batch was drawn shows it as a plain row. */
function useLiveRows(rows: readonly Row[]): (row: Row) => boolean {
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set())
  const keyOf = (row: Row) => `${row.index}:${row.commitmentHash}`
  const waiting = rows.filter((row) => row.status === 'COMMITTED').map(keyOf)
  if (waiting.some((key) => !seen.has(key))) setSeen(new Set([...seen, ...waiting]))
  return (row) => row.status === 'COMMITTED' || (row.status === 'REVEALED' && seen.has(keyOf(row)))
}

/** Somewhere else to go from a record that isn't there. */
const LOST_LINKS: readonly PageLink[] = [
  { label: 'Check a draw', to: CHECK_A_DRAW },
  { label: 'How it works', to: HOW_IT_WORKS },
  { label: 'Home', to: '/' },
]

/** The record-link field on its card: paste another link. Its hint already says to ask the
 * organiser, so nothing under it says so again. */
function RecordLinkCard() {
  return (
    <div className="record-link-card">
      <RecordLinkForm label="Record link" />
    </div>
  )
}

/** No record at this address (review-2 #6): the 404 page's pattern, with the record-link field. */
function RecordMissing() {
  return (
    <ErrorPage eyebrow="Public record" heading="No record at this address" aside={<RecordLinkCard />} links={LOST_LINKS}>
      The link may be mistyped, cut short, or from an old QR code. Paste the record link again, or scan the QR code on the projector.
    </ErrorPage>
  )
}

/** Board 6.6: the record never loaded. It is safe and unchanged, so say so; Try again, or another link. */
function RecordUnavailable() {
  return (
    <ErrorPage
      eyebrow="Public record"
      heading="We couldn’t load this record"
      action={
        <Button size="large" onClick={() => window.location.reload()}>
          Try again
        </Button>
      }
      aside={<RecordLinkCard />}
      links={LOST_LINKS}
    >
      Glassbowl can’t be reached right now. The record is stored safely, and nothing in it can be changed or removed. Try again in a
      moment.
    </ErrorPage>
  )
}

/** Board 6.5: placeholders for the numbers and a round while the record loads. */
function RecordLoading() {
  return (
    <div className="audit-loading" aria-busy="true" aria-label="Loading the record">
      <div className="audit-loading__stats">
        {[0, 1, 2, 3].map((stat) => (
          <Skeleton key={stat} width="100%" height={78} />
        ))}
      </div>
      <Skeleton width={280} height={28} />
      <Skeleton width="100%" height={16} />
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

/** The headline numbers, each on a ball: gold for the winners, dashed and neutral for the batches
 * set aside (routine, never an alarm: review M3). */
function Stats({ record }: { record: EventRecord }) {
  const { batches, winners, redraws, voids } = record.stats
  return (
    <dl className="audit-stats">
      <div className="audit-stat">
        <dt>{batches === 1 ? 'batch drawn' : 'batches drawn'}</dt>
        <dd>{batches}</dd>
      </div>
      <div className="audit-stat audit-stat--win">
        <dt>{winners === 1 ? 'winner' : 'winners'}</dt>
        <dd>{winners}</dd>
      </div>
      <div className="audit-stat">
        <dt>{redraws === 1 ? 'redraw, with its reason' : 'redraws, with their reasons'}</dt>
        <dd>{redraws}</dd>
      </div>
      <div className={voids > 0 ? 'audit-stat audit-stat--aside' : 'audit-stat'}>
        <dt>{voids === 1 ? 'batch set aside' : 'batches set aside'}</dt>
        <dd>{voids}</dd>
      </div>
    </dl>
  )
}
