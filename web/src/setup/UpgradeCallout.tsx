import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { type CheckoutStep, type EventSummary, type LiveEvent, startCheckout } from '../api'
import { CloseIcon, InfoIcon, TicketIcon, UploadIcon, WarningIcon } from '../components/icons'
import { EVENT_PASS_PLAN } from '../components/public/plans'
import { buttonClass } from '../components/ui/buttonClass'
import { TicketStub } from '../components/ui/TicketStub'
import { formatUntil } from '../lib/dates'
import { messageOf } from '../lib/errorMessages'
import { eventPath } from '../paths'

import {
  CONTACT,
  EVENT_PASS_ENTRIES,
  EVENT_PASS_OPERATORS,
  EVENT_PASS_PRICE,
  passCovers,
  planName,
} from './plan'
import { setupPath } from './steps'
import type { CheckoutReturn } from './useCheckoutReturn'

const count = (n: number) => n.toLocaleString('en-US')

/** The limit the organiser has reached: the list's size, the rounds, the logo, or (at the lock)
 * Free's live events at a time: the ``cap``, and the owner's ``live`` free events, soonest to end first. */
export type Limit =
  | { kind: 'entries'; total: number }
  | { kind: 'rounds' }
  | { kind: 'logo' }
  | { kind: 'free_events'; cap: number; live: LiveEvent[] }

const EITHER_WAY = 'Checking the draw stays free for everyone either way.'

/** More entries than even the Event Pass takes: no plan lifts the limit yet. */
const beyondEveryPlan = (limit: Limit) => limit.kind === 'entries' && limit.total > EVENT_PASS_ENTRIES

function title(event: EventSummary, limit: Limit): string {
  switch (limit.kind) {
    case 'entries':
      if (beyondEveryPlan(limit)) {
        return `${count(limit.total)} entries is more than any plan covers yet (up to ${count(EVENT_PASS_ENTRIES)}).`
      }
      return `This list has ${count(limit.total)} entries. ${planName(event)} covers up to ${count(event.limits.entries)}.`
    case 'rounds':
      return `${planName(event)} covers up to ${event.limits.rounds ?? 0} rounds.`
    case 'logo':
      return `On ${planName(event)}, the projector shows “Powered by Glassbowl”.`
    case 'free_events':
      return `${limit.cap === 2 ? 'Both' : `All ${limit.cap}`} of your live events on ${planName(event)} are taken.`
  }
}

function offer(event: EventSummary, limit: Limit): string {
  switch (limit.kind) {
    case 'entries':
      return `An Event Pass covers this event up to ${count(EVENT_PASS_ENTRIES)} entries for ${EVENT_PASS_PRICE}, paid once.`
    case 'rounds':
      return `An Event Pass gives this event unlimited rounds, operators to run the draw and your logo on the projector, for ${EVENT_PASS_PRICE} paid once.`
    case 'logo':
      return `An Event Pass puts your logo there instead, with unlimited rounds and operators to run the draw, for ${EVENT_PASS_PRICE} paid once.`
    case 'free_events': {
      const [first] = limit.live
      const when = first
        ? `The next slot frees up at ${formatUntil(first.live_until, event.time_zone)}, when ${first.name} releases it.`
        : 'The next slot frees up when one of your events releases it.'
      return `${when} Lock this list then, or get an Event Pass to lock it now: ${EVENT_PASS_PRICE}, paid once, and it doesn’t use a slot.`
    }
  }
}

/** Screen 3.7 and its kin, as an Event Pass ticket: the event has reached a limit of its plan. Offers the Event Pass when
 * it would lift it (paid on Polar's page, which sends the organiser back to ``step``); otherwise
 * says the Event Pass is the largest plan for now, on a ticket without the pass's stub. Only the owner can buy one: an operator is told
 * so instead of offered the button. While a payment is ``pending``, it says the pass is on its way
 * instead. */
export function UpgradeCallout({
  event,
  limit,
  step,
  pending = false,
}: {
  event: EventSummary
  limit: Limit
  step: CheckoutStep
  /** A payment is on its way: the limit still shows, so the page keeps its plan, but nothing
   * offers to buy again. */
  pending?: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const buyable = limit.kind === 'entries' ? passCovers(event, limit.total) : event.plan === 'FREE'
  const owner = event.role === 'owner'
  // Over the list's limit or Free's live events, the step can't go on without the pass: Buy leads.
  // At the rounds and the logo, Continue still works, so Buy steps back beside it.
  const blocking = limit.kind === 'entries' || limit.kind === 'free_events'

  useEffect(() => {
    // Back from Polar's page, a browser may restore this page as it was left: busy.
    const restored = (change: PageTransitionEvent) => change.persisted && setBusy(false)
    window.addEventListener('pageshow', restored)
    return () => window.removeEventListener('pageshow', restored)
  }, [])

  const buy = async () => {
    setBusy(true)
    setFailure(null)
    try {
      const { url } = await startCheckout(event.id, step)
      window.location.assign(url)
    } catch (error) {
      setFailure(messageOf(error))
      setBusy(false)
    }
  }

  return (
    <div className="upgrade" role="region" aria-labelledby={`upgrade-${limit.kind}`}>
      <TicketStub
        tone="primary"
        decorativeStub
        className="upgrade__ticket"
        stub={
          beyondEveryPlan(limit) ? undefined : (
            <span className="ticket-code ticket-code--vertical">{EVENT_PASS_PLAN.code}</span>
          )
        }
      >
        <p id={`upgrade-${limit.kind}`} className="heading-3 upgrade__title">
          {title(event, limit)}
        </p>
        {pending ? (
          <p>Your Event Pass is on its way. This lifts as soon as it reaches the event.</p>
        ) : buyable && limit.kind === 'free_events' ? (
          <p>{offer(event, limit)}</p>
        ) : buyable ? (
          <p>
            {offer(event, limit)} {EITHER_WAY} <Link to="/pricing">Compare plans</Link>
          </p>
        ) : (
          <p>
            The Event Pass, up to {count(EVENT_PASS_ENTRIES)} entries, is the largest plan for now: larger events are
            coming soon. {EITHER_WAY}
          </p>
        )}
        {failure && (
          <p role="alert" className="alert">
            {failure}
          </p>
        )}
        {buyable && !owner && !pending && <p className="small muted">Only the event’s owner can buy an Event Pass.</p>}
        <div className="upgrade__actions">
          {buyable && owner && !pending ? (
            <button
              type="button"
              className={buttonClass(blocking ? 'primary' : 'secondary')}
              disabled={busy}
              onClick={() => void buy()}
            >
              <TicketIcon />
              {busy ? 'Opening the payment page…' : `Buy Event Pass · ${EVENT_PASS_PRICE}`}
            </button>
          ) : null}
          {limit.kind === 'entries' && (
            <Link to={setupPath(event.id, 'entries')} className={buttonClass('ghost')}>
              <UploadIcon size={16} />
              Use a different file
            </Link>
          )}
        </div>
        {buyable && owner && !pending && (
          <p className="small muted">Secure checkout by Polar, our reseller. You’ll come back here.</p>
        )}
      </TicketStub>
    </div>
  )
}

/** The Event Pass arrived: what it added to the event, and for the owner, where to use it. */
function PassAdded({ event, onDismiss }: { event: EventSummary; onDismiss: () => void }) {
  return (
    <div role="status" className="callout callout--pass">
      <TicketIcon />
      <div className="callout__body">
        <p className="callout__strong">
          Event Pass added to {event.name}: up to {count(EVENT_PASS_ENTRIES)} entries, unlimited rounds, up to{' '}
          {EVENT_PASS_OPERATORS} operators, your logo on the projector.
        </p>
        {event.role === 'owner' && (
          <p className="callout__links">
            <Link to={`${eventPath(event.id)}?tab=people`}>Invite operators</Link>
            <Link to={setupPath(event.id, 'details')}>Add your logo</Link>
          </p>
        )}
      </div>
      <button type="button" className="callout__close" aria-label="Dismiss" onClick={onDismiss}>
        <CloseIcon />
      </button>
    </div>
  )
}

const NOTES = {
  waiting: 'Payment received, updating your event…',
  slow: `Your payment is taking longer than usual to reach us. Reload the page in a minute; if the pass still isn’t there, email ${CONTACT}.`,
  cancelled: 'Payment cancelled. Nothing was charged.',
} as const

/** Where a payment stands after Polar sent the organiser back, or the server heard it was paid: a
 * note while it's on its way, a warning (not an error: nothing failed) when it's slow, and what the
 * pass added once it lands, which ``onDismiss`` closes. */
export function CheckoutNote({
  status,
  event,
  onDismiss,
}: {
  status: CheckoutReturn
  event: EventSummary
  onDismiss: () => void
}) {
  if (status === 'none') return null
  if (status === 'done') return <PassAdded event={event} onDismiss={onDismiss} />
  const slow = status === 'slow'
  return (
    <div role="status" className={slow ? 'callout callout--warning' : 'callout'} aria-busy={status === 'waiting'}>
      {slow ? <WarningIcon /> : <InfoIcon />}
      <p>{NOTES[status]}</p>
    </div>
  )
}
