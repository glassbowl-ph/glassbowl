import { type Ref, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { type EventSummary, getEvent, listEvents, type LiveEvents } from '../api'
import { Bowl } from '../components/bowl/Bowl'
import { PlusIcon } from '../components/icons'
import { PageMain } from '../components/PageMain'
import { EmptyState, Skeleton } from '../components/PageStatus'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { buttonClass } from '../components/ui/buttonClass'
import { type PipState, ProgressPips } from '../components/ui/ProgressPips'
import { TicketStub } from '../components/ui/TicketStub'
import { EntryCount } from '../events/EntryCount'
import { retentionNote } from '../events/retention'
import { counted } from '../lib/counts'
import { formatShortDay } from '../lib/dates'
import { useLoaded } from '../lib/useLoaded'
import { auditPath, consolePath, eventPath } from '../paths'
import { LiveEventsInUse } from '../setup/LiveEventsNote'
import { usePageTitle } from '../seo/title'
import { PlanBadge } from '../setup/PlanBadge'
import './Events.css'

const ROLE_LABEL = { owner: 'Owner', operator: 'Operator' } as const

/** "Sat 17 Apr 2027 · 3 rounds", leaving out what isn't set up yet (the stub has the entries). */
function about(event: EventSummary): string {
  return [event.date && formatShortDay(event.date), event.round_count > 0 && counted(event.round_count, 'round', 'rounds')]
    .filter(Boolean)
    .join(' · ')
}

/** Screen 2.3, the signed-in start page: the events this account owns or helps run. Retry after a
 * failed load starts the page again, so it shows loading, then the list. */
export function Events() {
  usePageTitle('Your events')
  const [attempt, setAttempt] = useState(0)
  return <EventsPage key={attempt} retried={attempt > 0} onRetry={() => setAttempt((n) => n + 1)} />
}

/** Free's live events, as the server works them out for one of the account's own free events not locked yet:
 * ``GET /events`` doesn't carry them, so that event is read once, when the list arrives. A locked free event of
 * the account's own is what takes a slot, so with none there is nothing to show and nothing is read. ``null``
 * without such events, while it loads, or if it doesn't. */
function useLiveEvents(events: EventSummary[] | null): LiveEvents | null {
  const ownedFree = events?.filter((event) => event.role === 'owner' && event.plan === 'FREE')
  const draft = ownedFree?.some((event) => event.frozen_at !== null)
    ? ownedFree.find((event) => event.frozen_at === null)?.id
    : undefined
  const [live, setLive] = useState<{ id: string; live: LiveEvents | null } | null>(null)
  useEffect(() => {
    if (!draft) return
    let current = true
    getEvent(draft)
      .then((event) => current && setLive({ id: draft, live: event.live_events ?? null }))
      .catch(() => undefined) // Only a note: without it the list is still whole.
    return () => {
      current = false
    }
  }, [draft])
  return live && live.id === draft ? live.live : null
}

function EventsPage({ retried, onRetry }: { retried: boolean; onRetry: () => void }) {
  const { value: events, failed } = useLoaded(listEvents)
  const live = useLiveEvents(events)
  // After Retry the button is gone, so focus goes on to the first event (or the heading).
  const firstLink = useRef<HTMLAnchorElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (retried && events) (firstLink.current ?? heading.current)?.focus()
  }, [retried, events])

  return (
    <PageMain className="page events">
      <div className="events__header">
        <div className="events__title">
          <h1 ref={heading} tabIndex={-1} className="hero">
            Your events
          </h1>
          <p className="muted">
            Events you own or help run. Owners and operators set up and run the draw; only owners change the event’s details, people and plan.
          </p>
        </div>
        {/* With no events yet, the empty state below has the one New event. */}
        {events?.length !== 0 && (
          <Link to="/events/new" className={buttonClass()}>
            <PlusIcon />
            New event
          </Link>
        )}
      </div>
      {failed ? (
        <div role="alert" className="alert alert--panel">
          <p>Your events didn’t load. Check your connection, then try again.</p>
          <Button variant="secondary" size="small" onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : events === null ? (
        <EventsLoading />
      ) : events.length === 0 ? (
        <EmptyState
          heading="No events yet"
          figure={<Bowl size="mark" phase="idle" entries={0} />}
          action={
            <Link to="/events/new" className={buttonClass()}>
              <PlusIcon />
              New event
            </Link>
          }
        >
          Create an event, upload your list of entries, and run a draw anyone can check. Free up to 1,000 entries.
        </EmptyState>
      ) : (
        <>
          {live && <LiveEventsInUse live={live} />}
          <ul className="events__list" aria-label="Your events">
            {events.map((event, index) => (
              <EventTicket key={event.id} event={event} linkRef={index === 0 ? firstLink : undefined} />
            ))}
          </ul>
        </>
      )}
    </PageMain>
  )
}

/** Screen 2.5: placeholder tickets where the events will be, so nothing jumps when they arrive. */
function EventsLoading() {
  return (
    <ul className="events__list" aria-busy="true" aria-label="Loading your events">
      {[0, 1, 2].map((row) => (
        <TicketStub key={row} as="li" stubAt="start" className="event-ticket" stub={<Skeleton width={48} height={48} round />}>
          <div className="event-ticket__main">
            <div className="event-ticket__title">
              <Skeleton width={240} height={22} />
              <Skeleton width={280} height={14} />
              <Skeleton width={200} height={14} />
            </div>
            <div className="event-ticket__side">
              <Skeleton width={148} height={34} />
            </div>
          </div>
        </TicketStub>
      ))}
    </ul>
  )
}

/** Where an event's one next step goes, and what it says. */
function nextStep(event: EventSummary): { to: string; label: string; primary: boolean } {
  if (event.finished) return { to: auditPath(event.id), label: 'View public record', primary: false }
  if (event.frozen_at !== null) return { to: consolePath(event.id), label: 'Open console', primary: true }
  return { to: eventPath(event.id), label: 'Continue setup', primary: false }
}

/** The rounds as balls, with where the draw stands. The list says only whether an event has
 * finished, so a locked event's balls stay open until it has. */
function ticketProgress(event: EventSummary): { pips: PipState[]; label: string } {
  const rounds = event.round_count
  const pips = Array.from({ length: rounds }, (): PipState => (event.finished ? 'drawn' : 'next'))
  if (rounds === 0) return { pips, label: 'No rounds yet' }
  if (event.finished) return { pips, label: rounds === 1 ? 'The round is drawn' : `All ${rounds} rounds drawn` }
  if (event.frozen_at === null) return { pips, label: `${counted(rounds, 'round', 'rounds')} set up · not drawn yet` }
  return { pips, label: `${counted(rounds, 'round', 'rounds')} · not all drawn yet` }
}

function EventTicket({ event, linkRef }: { event: EventSummary; linkRef?: Ref<HTMLAnchorElement> }) {
  const step = nextStep(event)
  const progress = ticketProgress(event)
  const details = about(event)
  // Every ticket's step says the same ("Open console"), so it points at the ticket's title for context.
  const titleId = `event-${event.id}-title`
  return (
    <TicketStub as="li" stubAt="start" className="event-ticket" stub={<EntryCount entries={event.entry_count} limit={event.limits.entries} />}>
      <div className="event-ticket__main">
        <div className="event-ticket__title">
          <div className="event-ticket__name">
            {/* The name opens the event's page (setup, until the list is locked in). */}
            <h2 id={titleId} className="heading-2">
              <Link ref={linkRef} to={eventPath(event.id)}>
                {event.name}
              </Link>
            </h2>
            <PlanBadge event={event} />
          </div>
          {details && <p className="small muted">{details}</p>}
          {progress.pips.length > 0 ? (
            <ProgressPips pips={progress.pips} label={progress.label} />
          ) : (
            <p className="small muted">{progress.label}</p>
          )}
          {event.finished && <p className="caption faint">{retentionNote(event)}</p>}
        </div>
        {/* Status and the one next step sit in the same place on every ticket. */}
        <div className="event-ticket__side">
          <div className="event-ticket__status">
            <span className="small muted">{ROLE_LABEL[event.role]}</span>
            <StatusBadge event={event} />
          </div>
          <Link to={step.to} aria-describedby={titleId} className={buttonClass(step.primary ? 'primary' : 'secondary', 'small')}>
            {step.label}
          </Link>
        </div>
      </div>
    </TicketStub>
  )
}

function StatusBadge({ event }: { event: EventSummary }) {
  if (event.finished)
    return (
      <Badge kind="verified" size="small">
        Finished
      </Badge>
    )
  if (event.frozen_at !== null) return <Badge kind="locked" size="small" />
  return (
    <Badge kind="neutral" size="small">
      Setting up
    </Badge>
  )
}
