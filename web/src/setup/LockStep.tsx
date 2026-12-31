import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'

import { ApiError, type EventSummary, freezeEntries, getEvent, type LiveEvent } from '../api'
import { DownloadIcon, LockIcon, VerifiedIcon } from '../components/icons'
import { Checkbox } from '../components/ui/controls'
import { LOCKED_STATE } from '../events/lockedState'
import { counted, formatCount } from '../lib/counts'
import { formatShortDay } from '../lib/dates'
import { messageOf } from '../lib/errorMessages'
import { eventPath } from '../paths'

import { useList, useSetup } from './context'
import { idRange } from './ids'
import { LiveEventsNote } from './LiveEventsNote'
import { LockSeal } from './LockSeal'
import { OversizedRounds } from './OversizedRounds'
import { FREE_LIVE_EVENTS, planSummary } from './plan'
import { oversizedRounds } from './rounds'
import { setupPath } from './steps'
import { StepPage } from './StepPage'
import { todayIn } from './timeZones'
import { type Limit, UpgradeCallout } from './UpgradeCallout'
import { paying } from './useCheckoutReturn'
import { slotsFull } from './useLiveSlots'
import { useRounds } from './useRounds'

/** The plan limit a refused lock ran into, if the wizard can offer a way past it. Limits checked
 * earlier can still be hit here, for instance after a refund put the event back on Free. */
function limitOf(error: unknown, total: number): Limit | null {
  if (!(error instanceof ApiError) || error.code !== 'plan_limit_exceeded') return null
  const { limit, allowed, live } = (error.details ?? {}) as { limit?: string; allowed?: number; live?: LiveEvent[] }
  if (limit === 'entries') return { kind: 'entries', total }
  if (limit === 'rounds') return { kind: limit }
  if (limit === 'free_events') return { kind: limit, cap: allowed ?? FREE_LIVE_EVENTS, live: live ?? [] }
  return null
}

/** Free's live events as the server last worked them out, for a free event not locked yet. */
const liveEventsOf = (event: EventSummary) => (event.plan === 'FREE' ? (event.live_events ?? null) : null)

/** The seal's rim: "386 ENTRIES · AUTUMN FAIR RAFFLE 2027 · ", the name cut to fit. */
const sealText = (name: string, total: number | null) =>
  `${total === null ? '' : `${counted(total, 'entry', 'entries').toUpperCase()} · `}${name.toUpperCase().slice(0, 26)} · `

/** Why the lock is off, the round first: until every round fits, a free slot or the Event Pass
 * wouldn't open it. */
function lockFootnote(oversized: boolean, noSlot: boolean): string | null {
  if (oversized && noSlot) return 'Lock opens once every round fits the list, then when a slot frees up or with an Event Pass.'
  if (oversized) return 'Lock opens once every round fits the list.'
  if (noSlot) return 'Lock opens when a slot frees up, or with an Event Pass.'
  return null
}

/** Screen 3.6: a last look, then lock the list in for good. */
export function LockStep() {
  const { event, setEvent, checkout } = useSetup()
  const navigate = useNavigate()
  const [limit, setLimit] = useState<Limit | null>(null)
  // The event a refusal was answered for: a fresher read of it decides Free's live events instead.
  const [refusedFor, setRefusedFor] = useState<EventSummary | null>(null)
  const { summary, failed } = useList()
  const { rounds, failure: roundsFailure } = useRounds(event.id)
  const [checked, setChecked] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Free's live events change while setup is open (another event locked, or one ended): read them again here.
  useEffect(() => {
    let current = true
    getEvent(event.id)
      .then((fresh) => current && setEvent(fresh))
      .catch(() => {}) // the event setup opened with stands; the lock itself checks again
    return () => {
      current = false
    }
  }, [event.id, setEvent])

  const lock = async () => {
    setBusy(true)
    setFailure(null)
    setLimit(null)
    try {
      await freezeEntries(event.id)
      navigate(eventPath(event.id), { replace: true, state: LOCKED_STATE })
    } catch (error) {
      const reached = limitOf(error, summary?.total ?? 0)
      if (reached) setLimit(reached)
      else setFailure(messageOf(error))
      setRefusedFor(event)
      setBusy(false)
      // Refused for Free's live events: read them again, so the step shows when a slot frees up for good.
      if (reached?.kind === 'free_events') void getEvent(event.id).then(setEvent, () => {})
    }
  }

  const missing =
    summary?.total === 0 ? 'Add your entries first.' : rounds?.length === 0 ? 'Add at least one round first.' : null
  const ready = summary !== null && rounds !== null && !missing
  const oversized = ready ? oversizedRounds(summary.total, rounds) : []
  // With no live event left on Free, the lock is offered only with the Event Pass, before trying.
  const live = liveEventsOf(event)
  const full = live !== null && slotsFull(live)
  const refused = limit?.kind === 'free_events' && event.plan === 'FREE' && refusedFor === event ? limit : null
  const liveLimit: Limit | null =
    refused ?? (full ? { kind: 'free_events', cap: live.cap, live: live.others } : null)

  return (
    <StepPage
      step="lock"
      eventId={event.id}
      title="Lock in the list"
      intro="Before the first draw, the list is locked in. Once locked in, the list can’t change: no entry can be added, removed or reordered."
      error={failed ? 'The list didn’t load. Reload the page to try again.' : (missing ?? failure ?? roundsFailure)}
      busy={busy}
      continueLabel="Lock in the list"
      continueIcon={<LockIcon />}
      continueDisabled={!ready || !checked || liveLimit !== null || oversized.length > 0}
      back={setupPath(event.id, 'check')}
      footnote={lockFootnote(oversized.length > 0, liveLimit !== null)}
      onContinue={() => void lock()}
    >
      {limit && limit.kind !== 'free_events' && (
        <UpgradeCallout event={event} limit={limit} step="lock" pending={paying(checkout)} />
      )}
      <dl className="summary surface-card">
        <div className="summary__row">
          <dt className="label label--wide muted">Event</dt>
          <dd>
            {event.date
              ? `${event.name} · ${formatShortDay(event.date)}${event.date < todayIn(event.time_zone) ? ' (passed)' : ''}`
              : event.name}
          </dd>
        </div>
        <div className="summary__row">
          <dt className="label label--wide muted">Entries</dt>
          <dd>
            {summary
              ? [
                  formatCount(summary.total),
                  summary.first && summary.last && `IDs ${idRange(summary.first, summary.last)}`,
                  'no duplicates',
                ]
                  .filter(Boolean)
                  .join(' · ')
              : '…'}
          </dd>
        </div>
        <div className="summary__row">
          <dt className="label label--wide muted">Rounds</dt>
          <dd>
            {rounds === null
              ? '…'
              : rounds.length === 0
                ? 'None yet'
                : rounds.map((round) => (
                    <span key={round.number} className="summary__line">
                      {round.prize} · {counted(round.winners, 'winner', 'winners')}
                    </span>
                  ))}
          </dd>
        </div>
        <div className="summary__row">
          <dt className="label label--wide muted">Plan</dt>
          <dd>{planSummary(event)}</dd>
        </div>
      </dl>
      <OversizedRounds eventId={event.id} oversized={oversized} />
      {/* While a round doesn't fit, the Event Pass wouldn't open the lock: it isn't offered. */}
      {liveLimit
        ? oversized.length === 0 && <UpgradeCallout event={event} limit={liveLimit} step="lock" pending={paying(checkout)} />
        : live && <LiveEventsNote live={live} timeZone={event.time_zone} date={event.date} />}
      <div className="lock-moment">
        <div className="lock-points">
          <p className="label label--wide muted">When you lock in</p>
          <ul>
            <li>
              <LockIcon />
              The IDs and their order are fixed for every round.
            </li>
            <li>
              <VerifiedIcon />
              The list’s fingerprint goes into the public record, so anyone can check it later.
            </li>
            <li>
              <DownloadIcon size={16} />
              You can still download the ID list and send people their numbers.
            </li>
          </ul>
        </div>
        <LockSeal text={sealText(event.name, summary?.total ?? null)} stamping={busy} />
      </div>
      {/* Off whenever the lock is, but for the box itself: nothing to tick that couldn't be locked. */}
      <Checkbox
        checked={checked}
        disabled={!ready || liveLimit !== null || oversized.length > 0}
        onChange={(change) => setChecked(change.target.checked)}
      >
        I’ve checked the list. Lock it in.
      </Checkbox>
    </StepPage>
  )
}
