import { Link } from 'react-router'

import { type EventSummary, listEvents } from '../api'
import { PlusIcon } from '../components/icons'
import { Skeleton } from '../components/PageStatus'
import { Badge } from '../components/ui/Badge'
import { buttonClass } from '../components/ui/buttonClass'
import { formatShortDay } from '../lib/dates'
import { useLoaded } from '../lib/useLoaded'
import { auditPath, consolePath, eventPath } from '../paths'
import { PlanBadge } from '../setup/PlanBadge'
import './Events.css'

const ROLE_LABEL = { owner: 'Owner', operator: 'Operator' } as const

const counted = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** "Sat 17 Apr 2027 · 412 entries · 3 rounds", leaving out what isn't set up yet. */
function about(event: EventSummary): string {
  return [
    event.date && formatShortDay(event.date),
    event.entry_count > 0 && counted(event.entry_count, 'entry', 'entries'),
    event.round_count > 0 && counted(event.round_count, 'round', 'rounds'),
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Screen 2.3, the signed-in start page: the events this account owns or helps run. */
export function Events() {
  const { value: events, failed } = useLoaded(listEvents)

  return (
    <main className="page">
      <div className="events__header">
        <div className="events__title">
          <h1 className="heading-1">Your events</h1>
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
        <p role="alert" className="alert">
          Your events didn’t load. Reload the page to try again.
        </p>
      ) : events === null ? (
        <EventsLoading />
      ) : events.length === 0 ? (
        <div className="events__empty">
          <h2 className="heading-3">No events yet</h2>
          <p className="muted">
            Create an event, upload your list of entries, and run a draw anyone can check. Free up to 1,000 entries.
          </p>
          <Link to="/events/new" className={buttonClass()}>
            <PlusIcon />
            New event
          </Link>
        </div>
      ) : (
        <ul className="events__list">
          {events.map((event) => (
            <EventCard key={event.id} event={event} />
          ))}
        </ul>
      )}
    </main>
  )
}

/** Screen 2.5: placeholder rows where the events will be, so nothing jumps when they arrive. */
function EventsLoading() {
  return (
    <ul className="events__list" aria-busy="true" aria-label="Loading your events">
      {[0, 1, 2].map((row) => (
        <li key={row} className="event-card">
          <div className="event-card__title">
            <Skeleton width={240} height={20} />
            <Skeleton width={280} height={14} />
          </div>
          <Skeleton width={148} height={44} />
        </li>
      ))}
    </ul>
  )
}

/** Where an event's one next step goes, and what it says. */
function nextStep(event: EventSummary): { to: string; label: string; primary: boolean } {
  if (event.finished) return { to: auditPath(event.id), label: 'View record', primary: false }
  if (event.frozen_at !== null) return { to: consolePath(event.id), label: 'Open console', primary: true }
  return { to: eventPath(event.id), label: 'Continue setup', primary: false }
}

function EventCard({ event }: { event: EventSummary }) {
  const locked = event.frozen_at !== null
  const step = nextStep(event)
  return (
    <li className="event-card">
      <div className="event-card__title">
        <div className="event-card__name">
          <h2 className="heading-3">{event.name}</h2>
          <PlanBadge event={event} />
        </div>
        {about(event) && <p className="small muted">{about(event)}</p>}
      </div>
      <div className="event-card__status">
        <span className="small muted">{ROLE_LABEL[event.role]}</span>
        {event.finished ? (
          <Badge kind="verified" size="small">
            Finished · all checked
          </Badge>
        ) : locked ? (
          <Badge kind="locked" size="small" />
        ) : (
          <Badge kind="neutral" size="small">
            Setting up
          </Badge>
        )}
        <Link to={step.to} className={buttonClass(step.primary ? 'primary' : 'secondary', 'small')}>
          {step.label}
        </Link>
        {/* A finished event's page still has its entries, private data and winners. */}
        {event.finished && (
          <Link to={eventPath(event.id)} className={buttonClass('ghost', 'small')}>
            Event page
          </Link>
        )}
      </div>
    </li>
  )
}
