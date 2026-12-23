type Option = { value: string; label: string }

/** Old IANA names some browsers still list (and report as the device's zone), with the name the
 * time zone database uses now. The server knows both; new events get the current one. */
const CANONICAL: Record<string, string> = {
  'America/Argentina/ComodRivadavia': 'America/Argentina/Catamarca',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Godthab': 'America/Nuuk',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Louisville': 'America/Kentucky/Louisville',
  'America/Mendoza': 'America/Argentina/Mendoza',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Europe/Kiev': 'Europe/Kyiv',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Truk': 'Pacific/Chuuk',
}

/** Whether this browser's time zone data knows ``zone`` (one older than 2022 lacks
 * ``Europe/Kyiv``, say, and formatting with it would throw). */
function knows(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** The current IANA name for ``zone`` (``Asia/Calcutta`` is ``Asia/Kolkata``), if this browser
 * knows it; otherwise the old one, which the server accepts too. */
export const canonicalZone = (zone: string) => {
  const current = CANONICAL[zone]
  return current && knows(current) ? current : zone
}

export const browserZone = () => canonicalZone(Intl.DateTimeFormat().resolvedOptions().timeZone)

/** Noon UTC on ``day`` (``2027-04-12``), or now without one: the moment whose offset is shown. */
const momentOf = (day: string | undefined) => (day ? new Date(`${day}T12:00:00Z`) : new Date())

function offset(zone: string, at: Date): string {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' })
    .formatToParts(at)
    .find((part) => part.type === 'timeZoneName')?.value
  return (name ?? 'GMT').replace('GMT', 'UTC')
}

/** Today's date in ``zone``, as a date input takes it (``2026-12-23``). */
export function todayIn(zone: string | null | undefined, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const part = (type: string) => parts.find((each) => each.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

let zones: string[] | null = null
const cached = new Map<string, Option[]>()

/** Every IANA zone the browser knows, by its current name, as "Asia/Manila (UTC+8)" with the
 * offset on ``day`` (the event's date, so summer time shows as it will be; today without one),
 * plus ``current`` if it isn't one of them (an alias such as ``UTC``, or an old name an event
 * was saved with, such as ``Asia/Calcutta``). */
export function zoneOptions(current: string, day?: string): Option[] {
  zones ??= [...new Set(Intl.supportedValuesOf('timeZone').map(canonicalZone))].sort()
  const at = momentOf(day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined)
  const key = day ?? ''
  let options = cached.get(key)
  if (!options) {
    options = zones.map((zone) => ({ value: zone, label: `${zone.replaceAll('_', ' ')} (${offset(zone, at)})` }))
    cached.set(key, options)
  }
  if (!current || options.some((option) => option.value === current)) return options
  return [{ value: current, label: `${current} (${offset(current, at)})` }, ...options]
}
