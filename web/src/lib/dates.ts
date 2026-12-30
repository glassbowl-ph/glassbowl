/** An event's own calendar day (``2027-04-12``), formatted in UTC so no time zone shifts it. */
function format(day: string, options: Intl.DateTimeFormatOptions): string {
  const [year, month, date] = day.split('-').map(Number)
  return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, date)))
    .replace(',', '')
}

/** "Monday 12 April 2027": the public record's heading. */
export function formatDay(day: string): string {
  return format(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

/** "Mon 12 Apr 2027": the app's lists and summaries. */
export function formatShortDay(day: string): string {
  return format(day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
}

const dayIn = (at: Date, zone: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone })
    .format(at)
    .replace(',', '')

/** "Sat 19 Dec": the day that ends at ``iso``, which must be a midnight in ``timeZone`` (as this event's own
 * ``live_until`` always is), so the day shown is the one before it. Without a time zone, the server counts in UTC, so
 * this does too and says so. */
export function formatDayEnding(iso: string, timeZone: string | null): string {
  const day = dayIn(new Date(new Date(iso).getTime() - 1), timeZone ?? 'UTC')
  return timeZone ? day : `${day} UTC`
}

/** When something ends at ``iso``, as the clock reads in ``timeZone`` (this event's), after "until" or "at":
 * "the end of Sat 19 Dec" when that's a midnight there, otherwise the moment, "7:00 AM on Sat 3 Apr". Another event's
 * ``live_until`` is a midnight in its own zone, not necessarily in this one. Without a time zone, in UTC, saying so. */
export function formatUntil(iso: string, timeZone: string | null): string {
  const at = new Date(iso)
  const zone = timeZone ?? 'UTC'
  const suffix = timeZone ? '' : ' UTC'
  const clock = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZone: zone,
  }).format(at)
  if (clock === '00:00:00') return `the end of ${formatDayEnding(iso, timeZone)}`
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: zone })
    .format(at)
    .replace(/\s/g, ' ') // a narrow no-break space before AM/PM in newer ICU data
  return `${time}${suffix} on ${dayIn(at, zone)}`
}

/** "19:02": a moment's clock time on this device, as the check's receipt prints it. */
export const formatClockTime = (at: Date) => at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** "6 Mar, 12:40": a moment as the clock read in ``timeZone`` (the event's), such as when its list was locked in.
 * Without a time zone, in UTC, saying so. */
export function formatDayTime(iso: string, timeZone: string | null): string {
  const text = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: timeZone ?? 'UTC',
  }).format(new Date(iso))
  return timeZone ? text : `${text} UTC`
}

/** "20 April 2027": the day of a moment as the clock read in ``timeZone`` (the event's), such as when its names
 * were deleted. Without a time zone, in UTC, saying so. */
export function formatLongDay(iso: string, timeZone: string | null): string {
  const text = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: timeZone ?? 'UTC',
  }).format(new Date(iso))
  return timeZone ? text : `${text} UTC`
}
