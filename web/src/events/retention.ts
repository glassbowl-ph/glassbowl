import type { EventSummary } from '../api'
import { formatLongDay } from '../lib/dates'

/** ``day`` (``2027-04-12``) plus ``days`` calendar days. */
function addDays(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10)
}

/** The calendar day ``iso`` falls on in ``zone``. */
function dayOf(iso: string, zone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(iso))
  const part = (type: string) => parts.find((each) => each.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** What happens to the list's private columns, or what happened to them. The server counts the
 * days from the later of the event's date and its latest change (``rules/retention.py``), so a
 * past date, or draws after it, push the deletion later: the note says which it counted from. */
export function retentionNote(event: EventSummary): string {
  const zone = event.time_zone ?? 'UTC'
  // The zone always given, so a day without one reads as the server counts it, unmarked here.
  const day = (iso: string) => formatLongDay(iso, zone)
  if (event.private_deleted_at) {
    return `Names and other private columns were deleted on ${day(event.private_deleted_at)}. Entries show their IDs.`
  }
  if (!event.private_deletion_due) return 'Names and other private columns are kept until the event has a date.'
  const days = event.retention_days === 1 ? '1 day' : `${event.retention_days} days`
  // Due at the start of the day after the last kept one.
  const fromDate = event.date !== null && dayOf(event.private_deletion_due, zone) === addDays(event.date, event.retention_days + 1)
  const after = fromDate
    ? 'after the event'
    : event.date === null
      ? 'after the latest change to the event; another change moves it'
      : 'after the latest change to the event, which is later than its date; another change moves it'
  return `Names and other private columns are deleted on ${day(event.private_deletion_due)}, ${days} ${after}. IDs, fingerprints and the record stay.`
}
