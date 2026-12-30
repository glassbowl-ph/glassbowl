import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router'

import { InfoIcon } from '../components/icons'
import { Symbol } from '../components/Logo'
import { PageMain } from '../components/PageMain'
import { ErrorPage, type PageLink, Skeleton } from '../components/PageStatus'
import { MissedBall } from '../components/public/MissedBall'
import { RecordLinkForm } from '../components/public/RecordLinkForm'
import { HOW_IT_WORKS } from '../components/public/sections'
import { StillBowl } from '../components/public/StillBowl'
import { Button } from '../components/ui/Button'
import { counted, formatCount, plural } from '../lib/counts'
import { formatDay } from '../lib/dates'
import { useDue } from '../lib/time'
import { PublicError, type PublicEvent, type PublicResult, publicEvent } from '../public/publicApi'
import { usePublicState } from '../public/usePublicState'
import { ThemeToggle } from '../theme/ThemeToggle'
import { changedSince } from './checked'
import { CheckPanel } from './CheckPanel'
import { EntryList } from './EntryList'
import { batchAnchor, dueUntil, type EventRecord, isLive, type Row, recordOf, waitingKeys } from './record'
import { DetailsFailed, TicketCheckLoading } from './RecordDetails'
import { RoundSection } from './RoundSection'
import { TicketCheck } from './TicketCheck'
import { type CheckState, useCheck } from './useCheck'
import { useEntries } from './useEntries'
import './audit.css'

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
  const [detailsFailed, setDetailsFailed] = useState(false)
  // Bumped by Try again, to ask for the details once more.
  const [attempt, setAttempt] = useState(0)

  // The details are asked for again until the list is locked in: when the connection comes back,
  // when the record moves (the list may have been locked in since), and when Try again is pressed
  // after a failed load. Never on a timer: a quiet record would otherwise ask forever.
  const version = live.index?.version ?? null
  const settled = about?.entries != null
  const { online } = live
  useEffect(() => {
    if (settled || !online) return
    let current = true
    publicEvent(eventId, { fresh: version !== null || attempt > 0 })
      .then((found) => {
        if (!current) return
        setAbout(found)
        setDetailsFailed(false)
      })
      .catch((error: unknown) => {
        if (!current) return
        // No such record (a 422 is an ID that isn't one); anything else leaves the details as they
        // were, and says so.
        if (isMissingRecord(error)) setMissing(true)
        else setDetailsFailed(true)
      })
    return () => {
      current = false
    }
  }, [eventId, version, settled, online, attempt])

  const record = useMemo(() => (live.index ? recordOf(live.index, live.results) : null), [live.index, live.results])
  // Ask often only while a batch is about to be revealed: one held until its round ends, or
  // locked in and left, would otherwise keep every open phone polling the server for hours. One
  // timer to the last moment a batch is due; only the live rows tick.
  const until = record ? dueUntil(record.rows) : null
  const past = useDue(until, live.skew)
  const due = until !== null && !past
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
  const gone = live.missing || missing
  const unavailable = !gone && !live.online && record === null

  return (
    <div className="audit">
      <header className="audit-top">
        <div className="audit-top__inner">
          <Link to="/" className="audit-top__place" aria-label="Glassbowl home">
            <Symbol size={24} />
            <span className="audit-top__word">glassbowl</span>
          </Link>
          {about && !gone && !unavailable && (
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
        {gone ? (
          <RecordMissing />
        ) : unavailable ? (
          <RecordUnavailable />
        ) : (
          <Record
            eventId={eventId}
            about={about}
            record={record}
            online={live.online}
            asleep={live.asleep}
            skew={live.skew}
            check={check.state}
            onCheck={() => void check.start()}
            detailsFailed={detailsFailed}
            onRetryDetails={() => setAttempt((n) => n + 1)}
          />
        )}
      </PageMain>
    </div>
  )
}

/** Whether the public details say there's no record here: a 404, or a 422 for an ID that isn't one. */
const isMissingRecord = (error: unknown) => error instanceof PublicError && (error.status === 404 || error.status === 422)

function Record({ eventId, about, record, online, asleep, skew, check, onCheck, detailsFailed, onRetryDetails }: {
  eventId: string
  about: PublicEvent | null
  record: EventRecord | null
  online: boolean
  asleep: boolean
  /** How far the server's clock is ahead of this one, for the live rows' countdowns. */
  skew: number
  check: CheckState
  onCheck: () => void
  /** The details failed to load the last time they were asked for. */
  detailsFailed: boolean
  onRetryDetails: () => void
}) {
  const entries = useEntries(eventId)
  const facts = [
    about?.date ? formatDay(about.date) : null,
    about?.organiser ? `run by ${about.organiser}` : null,
    about?.entries ? counted(about.entries.count, 'entry', 'entries') : null,
    record ? counted(record.rounds.length, 'round', 'rounds') : null,
    'updated after every batch',
  ].filter(Boolean)
  const rows = record?.rows ?? NO_ROWS
  const checks = check.phase === 'done' ? check.verdict.batches : null
  const [drawn, later] = partition(record?.rounds ?? [], (round) => round.rows.length > 0)
  const live = useLiveRows(rows)
  const waiting = rows.find((row) => row.status === 'COMMITTED')
  const stale = useMemo(() => check.phase === 'done' && changedSince(rows, check.verdict.batches), [rows, check])

  return (
    <>
      <div className="audit-head">
        <p className="page-eyebrow">Public record</p>
        <h1 className="hero audit-title">
          {about ? (
            about.name
          ) : (
            <>
              <span className="visually-hidden">Raffle record</span>
              <Skeleton width="60%" height={48} />
            </>
          )}
        </h1>
        <p className="audit-facts">{facts.join(' · ')}</p>
        {waiting && (
          <a className="audit-jump" href={`#${batchAnchor(waiting)}`}>
            <span className="audit-jump__dot" aria-hidden="true" />
            Live · Round {waiting.round} · Batch {waiting.batch} is locked in
          </a>
        )}
      </div>
      {about === null && <TicketCheckLoading />}
      {about?.entries && <TicketCheck record={record} example={entries.range?.first ?? null} load={entries.load} />}
      {/* Always in the page, so screen readers announce what appears in it. */}
      <div role="status" className="audit-status">
        {!online && (
          <p className="alert">
            Glassbowl can’t be reached right now. This is the record as last loaded; it updates when the connection is back.
          </p>
        )}
        {online && detailsFailed && <DetailsFailed onRetry={onRetryDetails} />}
        {online && asleep && (
          <p className="audit-status__note">Nothing has happened for a while, so updates are paused. Tap the page to check for new draws.</p>
        )}
      </div>
      {record && <Stats record={record} />}
      <div className="surface-card audit-statement">
        <span className="audit-statement__icon">
          <InfoIcon />
        </span>
        <div>
          <p className="heading-3 audit-statement__title">Who decides disqualifications</p>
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
        rows={rows}
        state={check}
        stale={stale}
        onStart={onCheck}
        onFindId={findId}
      />
      {record === null && <RecordLoading />}
      {drawn.map((round, i) => (
        <RoundSection
          key={round.round.round}
          record={round}
          isFirst={i === 0}
          first={round.round.round === record?.rounds[0]?.round.round}
          skew={skew}
          checks={checks}
          isLive={live}
          pool={about?.entries?.count ?? 0}
        />
      ))}
      {later.map((round) => (
        <p key={round.round.round} className="audit-later">
          Round {round.round.round}
          {round.round.prize && ` · ${round.round.prize}`} · {counted(round.round.winners, 'winner', 'winners')} · not drawn yet
        </p>
      ))}
      {about && (
        <EntryList
          eventId={eventId}
          entries={about.entries}
          timeZone={about.timeZone}
          record={record}
          load={entries.load}
          range={entries.range}
        />
      )}
    </>
  )
}

const NO_ROWS: Row[] = []

/** ``items`` split by ``test``: those that pass, then the rest. */
function partition<T>(items: readonly T[], test: (item: T) => boolean): [T[], T[]] {
  const yes: T[] = []
  const no: T[] = []
  for (const item of items) (test(item) ? yes : no).push(item)
  return [yes, no]
}

/** The batches shown live, in place (``isLive``): each one locked in and waiting, and each this
 * page saw waiting, so its winners lift into its row once revealed and it stays open after. The
 * rows seen waiting are kept as state, updated while rendering when new ones appear (React's own
 * pattern; a ref can't be read while rendering). */
function useLiveRows(rows: readonly Row[]): (row: Row) => boolean {
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set())
  const waiting = useMemo(() => waitingKeys(rows), [rows])
  if (waiting.some((key) => !seen.has(key))) setSeen(new Set([...seen, ...waiting]))
  return useCallback((row: Row) => isLive(row, seen), [seen])
}

/** Somewhere else to go from a record that isn't there. */
const LOST_LINKS: readonly PageLink[] = [
  { label: 'How it works', to: HOW_IT_WORKS },
  { label: 'Home', to: '/' },
]

/** The record-link field on its card: paste another link. Its hint already says to ask the
 * organiser, so nothing under it says so again, and it is Check a draw's own form, labelled as
 * there, so the links under it don't offer Check a draw again. */
function RecordLinkCard() {
  return (
    <div className="record-link-card">
      <RecordLinkForm />
    </div>
  )
}

/** No record at this address (review-2 #6): the 404 page's pattern, with the record-link field. */
function RecordMissing() {
  return (
    <ErrorPage
      eyebrow="Public record"
      heading="No record at this address"
      aside={<RecordLinkCard />}
      links={LOST_LINKS}
      figure={<MissedBall />}
    >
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
      figure={<StillBowl />}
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
      <Stat n={batches} one="batch drawn" many="batches drawn" />
      <Stat n={winners} one="winner" many="winners" modifier="win" />
      <Stat n={redraws} one="redraw, with its reason" many="redraws, with their reasons" />
      <Stat n={voids} one="batch set aside" many="batches set aside" modifier={voids > 0 ? 'aside' : undefined} />
    </dl>
  )
}

/** One headline number on its ball, and what it counts. */
function Stat({ n, one, many, modifier }: { n: number; one: string; many: string; modifier?: 'win' | 'aside' }) {
  return (
    <div className={modifier ? `surface-card audit-stat audit-stat--${modifier}` : 'surface-card audit-stat'}>
      <dt>{plural(n, one, many)}</dt>
      <dd>{formatCount(n)}</dd>
    </div>
  )
}
