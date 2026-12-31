import { type ReactNode, useState } from 'react'
import { useNavigate } from 'react-router'

import { createEvent, type EventFields, type EventSummary, updateEvent } from '../api'
import { Callout } from '../components/ui/controls'
import { SelectField, TextField } from '../components/ui/TextField'
import { formatDay, formatShortDay } from '../lib/dates'
import { fieldError, messageOf } from '../lib/errorMessages'
import { eventsPath } from '../paths'

import { useSetup } from './context'
import { LiveEventsInUse } from './LiveEventsNote'
import { setupPath } from './steps'
import { LogoSection } from './LogoSection'
import { StepPage } from './StepPage'
import { browserZone, todayIn, zoneOptions } from './timeZones'
import type { CheckoutReturn } from './useCheckoutReturn'
import { slotsFull, useLiveSlots } from './useLiveSlots'

const DEFAULT_RETENTION_DAYS = 30
const RETENTION_CHOICES = [7, 14, 30, 60, 90]

const DAY_MS = 24 * 60 * 60 * 1000

/** Whether keeping the private columns ``days`` instead would have them deleted now. */
function deletesNow(event: EventSummary | undefined, days: number): boolean {
  if (!event?.private_deletion_due || days >= event.retention_days) return false
  return Date.parse(event.private_deletion_due) - (event.retention_days - days) * DAY_MS <= Date.now()
}

/** The choices of how long to keep private columns, with the event's own if it's another. */
function retentionOptions(current: number) {
  const days = RETENTION_CHOICES.includes(current) ? RETENTION_CHOICES : [current, ...RETENTION_CHOICES].sort((a, b) => a - b)
  return days.map((n) => ({ value: String(n), label: n === 0 ? 'Until the day after the event' : `${n} days after the event` }))
}

/** The date in words under the date field, "Saturday 2 October 2027 · Asia/Manila", so the native
 * field's order (10/02 or 02/10) can't mislead (review-2 #19). */
const dateReadBack = (date: string, zone: string) =>
  date ? `${formatDay(date)} · ${zone.replaceAll('_', ' ')}` : undefined

/** Screen 3.1 for a new event: creating it is the first step. With both of Free's live slots taken, it says so
 * before the draft gets as far as the lock (an Event Pass still locks). */
export function NewEvent() {
  const slots = useLiveSlots(true)
  return <DetailsForm note={slots && slotsFull(slots) ? <LiveEventsInUse live={slots} /> : null} />
}

/** Screen 3.1 again, from the stepper: change the event's details. Only the owner can; an operator
 * sees them read-only, so the stepper is the same for both (#90). */
export function DetailsStep() {
  const { event, setEvent, checkout } = useSetup()
  return event.role === 'owner' ? (
    <DetailsForm event={event} onSaved={setEvent} checkout={checkout} />
  ) : (
    <DetailsSummary event={event} />
  )
}

/** The event's details as an operator sees them in setup: nothing to save, Continue goes on. */
function DetailsSummary({ event }: { event: EventSummary }) {
  const navigate = useNavigate()
  const rows = [
    ['Event name', event.name],
    ['Date', event.date ? formatShortDay(event.date) : 'Not set'],
    ['Time zone', event.time_zone ?? 'Not set'],
    ['Organiser shown publicly', event.organiser ?? 'Not set'],
  ]
  return (
    <StepPage
      step="details"
      eventId={event.id}
      title="The event"
      intro="Only the event’s owner can change these details. You can set up the rounds and the list."
      back={eventsPath}
      onContinue={() => navigate(setupPath(event.id, 'rounds'))}
    >
      <dl className="summary">
        {rows.map(([term, value]) => (
          <div key={term} className="summary__row">
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </StepPage>
  )
}

/** The details form, for a new event or (with ``event`` and ``onSaved``) the owner's own, where
 * the logo section shows a ``checkout`` on its way. */
function DetailsForm({
  event,
  onSaved,
  checkout = 'none',
  note,
}: {
  event?: EventSummary
  onSaved?: (event: EventSummary) => void
  checkout?: CheckoutReturn
  /** Shown above the fields. */
  note?: ReactNode
}) {
  const navigate = useNavigate()
  const [name, setName] = useState(event?.name ?? '')
  const [date, setDate] = useState(event?.date ?? '')
  const [zone, setZone] = useState(event?.time_zone ?? browserZone())
  const [organiser, setOrganiser] = useState(event?.organiser ?? '')
  const [retention, setRetention] = useState(event?.retention_days ?? DEFAULT_RETENTION_DAYS)
  const [confirmingDeletion, setConfirmingDeletion] = useState(false)
  const [nameMissing, setNameMissing] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  // A new date can't be in the past, in the event's time zone (the server's rule too). A date
  // already saved stays as it is, so an event that has happened can still be edited.
  const dateChanging = !event || date !== (event.date ?? '')
  const today = todayIn(zone)
  const pastDate = dateChanging && date !== '' && date < today
  const save = async () => {
    if (!name.trim()) {
      setNameMissing(true)
      return
    }
    if (pastDate) return
    if (deletesNow(event, retention) && !confirmingDeletion) {
      setConfirmingDeletion(true) // shown below; Continue again confirms
      return
    }
    const fields: EventFields = {
      name: name.trim(),
      date: date || null,
      time_zone: zone || null,
      organiser: organiser.trim() || null,
      retention_days: retention,
    }
    setBusy(true)
    setFailure(null)
    try {
      const saved = event ? await saveChanges(event, fields) : await createEvent(fields)
      onSaved?.(saved)
      // Replacing the blank form in history, so Back can't create the event twice.
      navigate(setupPath(saved.id, 'rounds'), { replace: !event })
    } catch (error) {
      setFailure(error)
      setBusy(false)
    }
  }

  const fieldFailures = ['name', 'date', 'time_zone', 'organiser', 'retention_days'].map((field) => fieldError(failure, field))
  const [nameError, dateError, zoneError, organiserError, retentionError] = fieldFailures

  return (
    <StepPage
      step="details"
      eventId={event?.id}
      title="Name your event"
      intro="This is what the audience sees on the projector and on the public record."
      error={failure && !fieldFailures.some(Boolean) ? messageOf(failure) : null}
      busy={busy}
      back={eventsPath}
      backLabel="Cancel"
      onContinue={() => void save()}
    >
      {note}
      <div className="setup__fields">
        <TextField
          label="Event name"
          value={name}
          maxLength={200}
          required
          autoComplete="off"
          error={nameMissing && !name.trim() ? 'Give the event a name.' : nameError}
          onChange={(change) => setName(change.target.value)}
        />
        <div className="setup__row">
          <TextField
            label="Date"
            type="date"
            value={date}
            min={dateChanging ? today : undefined}
            helper={dateReadBack(date, zone)}
            error={pastDate ? 'The date can’t be in the past. Pick today or a later date.' : dateError}
            onChange={(change) => setDate(change.target.value)}
          />
          <SelectField
            label="Time zone"
            value={zone}
            options={zoneOptions(zone, date)}
            error={zoneError}
            onChange={(change) => setZone(change.target.value)}
          />
        </div>
        <TextField
          label="Organiser shown publicly"
          value={organiser}
          maxLength={200}
          helper="Shown on the public record so people know who ran the draw."
          error={organiserError}
          onChange={(change) => setOrganiser(change.target.value)}
        />
        <SelectField
          label="Keep names and other private columns"
          value={String(retention)}
          options={retentionOptions(retention)}
          helper="Then they’re deleted for good. IDs, fingerprints and the record stay, so anyone can still check the draws."
          error={retentionError}
          disabled={Boolean(event?.private_deleted_at)}
          onChange={(change) => {
            setRetention(Number(change.target.value))
            setConfirmingDeletion(false)
          }}
        />
        {confirmingDeletion && (
          <Callout>
            The event ended more than {retention} days ago, so the names and other private columns will be deleted
            within the hour, for good. Press Continue again to confirm.
          </Callout>
        )}
        {!event && (
          <Callout>
            Free up to 1,000 entries. If your list is bigger, you can buy an Event Pass when you add it.
          </Callout>
        )}
      </div>
      {event && onSaved && <LogoSection event={event} onChange={onSaved} checkout={checkout} />}
    </StepPage>
  )
}

/** Sends only the fields that differ, so an unchanged event logs nothing. */
async function saveChanges(event: EventSummary, fields: EventFields): Promise<EventSummary> {
  const changes = Object.fromEntries(
    (Object.keys(fields) as (keyof EventFields)[])
      .filter((key) => fields[key] !== event[key])
      .map((key) => [key, fields[key]]),
  )
  return Object.keys(changes).length ? updateEvent(event.id, changes) : event
}
