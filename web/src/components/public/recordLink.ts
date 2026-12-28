/** What a pasted public record link holds: the event's ID, or why it isn't one. */
export type RecordLinkInput = { kind: 'id'; id: string } | { kind: InvalidRecordLink }

export type InvalidRecordLink = 'empty' | 'not-a-link' | 'bad-id'

/** What the record link field says about each link it can't open (check.html). */
export const RECORD_LINK_MESSAGES: Record<InvalidRecordLink, string> = {
  empty: 'Paste the public record link. Scan the QR code on the projector, or ask the organiser for it.',
  'not-a-link': 'That isn’t a Glassbowl record link. Record links start with glassbowl.app/v/ and end in a long ID.',
  'bad-id':
    'That link looks cut short or mistyped: the ID after /v/ should be 32 letters and numbers in five groups. Copy the whole link again.',
}

const PUBLIC_HOST = 'glassbowl.app'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** ``/v`` and the ID after it, if any: a bare ``/v/`` is a link cut short, not some other page. */
const RECORD_PATH = /^\/v(?:\/([^/]*))?$/i

/** The hosts a record link may name: the public site, and wherever this app is running (a
 * preview or a local server). Pre-rendering has no window, so only the public site there. */
function recordHosts(): string[] {
  return typeof window === 'undefined' ? [PUBLIC_HOST] : [PUBLIC_HOST, window.location.host.toLowerCase()]
}

/** The host and path of a link, without its scheme, ``www.``, query, hash or trailing slash. */
function hostAndPath(link: string): { host: string; path: string } {
  const bare = link
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
  const slash = bare.indexOf('/')
  return slash === -1
    ? { host: bare.toLowerCase(), path: '' }
    : { host: bare.slice(0, slash).toLowerCase(), path: bare.slice(slash) }
}

/** The event ID in a public record link (``glassbowl.app/v/<uuid>``), lowercased. Only links:
 * events have no codes or slugs to type. */
export function recordIdFrom(raw: string): RecordLinkInput {
  const link = raw.trim()
  if (!link) return { kind: 'empty' }
  const { host, path } = hostAndPath(link)
  const record = RECORD_PATH.exec(path)
  if (!record || !recordHosts().includes(host)) return { kind: 'not-a-link' }
  const id = (record[1] ?? '').toLowerCase()
  return UUID.test(id) ? { kind: 'id', id } : { kind: 'bad-id' }
}
