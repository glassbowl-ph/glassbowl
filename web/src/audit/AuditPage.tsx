import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router'

import { InfoIcon } from '../components/icons'
import { ErrorPage, type PageLink, Skeleton } from '../components/PageStatus'
import { MissedBall } from '../components/public/MissedBall'
import { PublicPage } from '../components/public/PublicPage'
import { RecordLinkForm } from '../components/public/RecordLinkForm'
import { HOW_IT_WORKS } from '../components/public/sections'
import { StillBowl } from '../components/public/StillBowl'
import { Button } from '../components/ui/Button'
import { counted, formatCount, plural } from '../lib/counts'
import { formatDay } from '../lib/dates'
import { useDue } from '../lib/time'
import { MissingEvent, type PublicEvent, type PublicResult, publicEvent } from '../public/publicApi'
import { usePublicState } from '../public/usePublicState'
import { usePageTitle } from '../seo/title'
import { changedSince } from './checked'
import { CheckPanel } from './CheckPanel'
import { EntryList } from './EntryList'
import {
  batchAnchor,
  CLOSED_EVENT,
  dueUntil,
  type EventRecord,
  heldForGood,
  isLive,
  type Row,
  recordOf,
  waitingKeys,
} from './record'
import { DetailsFailed, type DetailsRetry, RecordTitle, TicketCheckLoading } from './RecordDetails'
import { RecordTopBar } from './RecordTopBar'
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
  const [details, setDetails] = useState<DetailsLoad>('ok')
  // Bumped by Try again, to ask for the details once more.
  const [attempt, setAttempt] = useState(0)
  const retryDetails = useCallback(() => {
    setDetails('retrying')
    setAttempt((n) => n + 1)
  }, [])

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
        setDetails('ok')
      })
      .catch((error: unknown) => {
        if (!current) return
        // Anything but no such record leaves the details as they were, and says so.
        if (error instanceof MissingEvent) setMissing(true)
        else setDetails('failed')
      })
    return () => {
      current = false
    }
  }, [eventId, version, settled, online, attempt])

  const record = useMemo(() => (live.index ? recordOf(live.index, live.results) : null), [live.index, live.results])
  // A closed event's batches held back for good (live view off, a round that can't end now), unless
  // its closure is on the record, which published them.
  const closed = about?.closed ?? false
  const released = about?.released ?? false
  const holdsForGood = closed && !released
  const held = useMemo(() => (record && holdsForGood ? heldForGood(record) : NONE_HELD), [record, holdsForGood])
  // Ask often only while a batch is about to be revealed: one held until its round ends, or
  // locked in and left, would otherwise keep every open phone polling the server for hours. One
  // timer to the last moment a batch is due; only the live rows tick.
  const until = record ? dueUntil(record.rows.filter((row) => !held.has(row.index))) : null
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
  // The event's name, once it's known and there's a record to go with it.
  const eventName = about && !gone && !unavailable ? about.name : null
  // "Spring Fair · public record", or "Public record" alone.
  const recordWord = eventName ? 'public record' : 'Public record'
  usePageTitle(eventName, recordWord)

  return (
    <PublicPage header={<RecordTopBar eventName={eventName} />} className="public-inner audit__content">
      {gone ? (
        <RecordMissing />
      ) : unavailable ? (
        <RecordUnavailable />
      ) : (
        <Record
          eventId={eventId}
          about={about}
          record={record}
          held={held}
          online={live.online}
          asleep={live.asleep}
          skew={live.skew}
          check={check.state}
          onCheck={() => void check.start()}
          detailsRetry={details === 'ok' ? null : { retry: retryDetails, retrying: details === 'retrying' }}
        />
      )}
    </PublicPage>
  )
}

/** Where the details stand: loading or loaded (``ok``), failed, or asked for again by Try again. */
type DetailsLoad = 'ok' | 'failed' | 'retrying'

function Record({ eventId, about, record, held, online, asleep, skew, check, onCheck, detailsRetry }: {
  eventId: string
  about: PublicEvent | null
  record: EventRecord | null
  /** Batches held back for good on a closed event (``heldForGood``): neither live nor waiting. */
  held: ReadonlySet<number>
  online: boolean
  asleep: boolean
  /** How far the server's clock is ahead of this one, for the live rows' countdowns. */
  skew: number
  check: CheckState
  onCheck: () => void
  /** Set while the details have failed to load: the way to ask again. */
  detailsRetry: DetailsRetry | null
}) {
  const entries = useEntries(eventId)
  const title = useFocusAfterRetry(detailsRetry?.retrying ?? false, about !== null)
  const closed = about?.closed ?? false
  const released = about?.released ?? false
  // Closed before anything was locked in: there are no draws to show or check.
  const neverDrawn = closed && record !== null && record.rows.length === 0
  const facts = [
    about?.date ? formatDay(about.date) : null,
    about?.organiser ? `run by ${about.organiser}` : null,
    about?.entries ? counted(about.entries.count, 'entry', 'entries') : null,
    record ? counted(record.rounds.length, 'round', 'rounds') : null,
    closed ? null : 'updated after every batch',
  ].filter(Boolean)
  const rows = record?.rows ?? NO_ROWS
  const checks = check.phase === 'done' ? check.verdict.batches : null
  const [drawn, later] = partition(record?.rounds ?? [], (round) => round.rows.length > 0)
  const live = useLiveRows(rows, held)
  const waiting = rows.find((row) => row.status === 'COMMITTED' && !held.has(row.index))
  const stale = useMemo(() => check.phase === 'done' && changedSince(rows, check.verdict.batches), [rows, check])

  return (
    <>
      <div className="audit-head">
        <RecordTitle name={about?.name ?? null} ref={title} />
        <p className="audit-facts">{facts.join(' · ')}</p>
        {closed && (
          <p className="callout callout--info audit-closed">
            <InfoIcon />
            <span>
              {neverDrawn
                ? 'The organiser closed this event before any draw, so nothing will be drawn.'
                : 'The organiser closed this event, so no more draws will happen. Every draw on this record still checks.'}
            </span>
          </p>
        )}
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
        {online && detailsRetry && <DetailsFailed {...detailsRetry} />}
        {online && asleep && (
          <p className="audit-status__note">Nothing has happened for a while, so updates are paused. Tap the page to check for new draws.</p>
        )}
      </div>
      {record && !neverDrawn && <Stats record={record} />}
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
      {!neverDrawn && (
        <CheckPanel
          eventId={eventId}
          eventName={about?.name ?? 'this raffle'}
          rows={rows}
          state={check}
          stale={stale}
          onStart={onCheck}
          onFindId={findId}
        />
      )}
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
          closed={closed}
          released={released}
        />
      ))}
      {later.map((round) => (
        <p key={round.round.round} className="audit-later">
          Round {round.round.round}
          {round.round.prize && ` · ${round.round.prize}`} · {counted(round.round.winners, 'winner', 'winners')} ·{' '}
          {closed ? `not drawn: ${CLOSED_EVENT}` : 'not drawn yet'}
        </p>
      ))}
      {about && (
        <EntryList
          eventId={eventId}
          entries={about.entries}
          privateDeleted={about.privateDeleted}
          closed={closed}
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
const NONE_HELD: ReadonlySet<number> = new Set()

/** A ref for the title, which takes focus when the details arrive after Try again: the button had
 * focus and goes with the note, which would leave focus on the page itself. */
function useFocusAfterRetry(retrying: boolean, loaded: boolean) {
  const title = useRef<HTMLHeadingElement>(null)
  const pressed = useRef(false)
  useEffect(() => {
    if (retrying) {
      pressed.current = true
      return
    }
    if (pressed.current && loaded) title.current?.focus()
    pressed.current = false
  }, [retrying, loaded])
  return title
}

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
 * pattern; a ref can't be read while rendering). A batch ``held`` back for good is never live: it
 * waits for nothing. */
function useLiveRows(rows: readonly Row[], held: ReadonlySet<number>): (row: Row) => boolean {
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set())
  const waiting = useMemo(() => waitingKeys(rows.filter((row) => !held.has(row.index))), [rows, held])
  if (waiting.some((key) => !seen.has(key))) setSeen(new Set([...seen, ...waiting]))
  return useCallback((row: Row) => !held.has(row.index) && isLive(row, seen), [seen, held])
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
