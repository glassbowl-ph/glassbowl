import { API_URL } from '../api'

/** The event's public, cacheable views (``/public/events/...``): what anyone may see, needing no
 * account. The presenter polls the version and loads the index and results it points to; indexes
 * and results never change once they exist, so each is fetched once. They hold entry IDs only. */

export type PublicVersion = { version: number; index: string }

/** A round's settings, as logged in its ``round.configured`` record. */
export type PublicRound = {
  round: number
  prize: string
  winners: number
  batchSize: number
  priorWinners: 'EXCLUDE' | 'INCLUDE'
  liveView: boolean
}

export type PublicBatchStatus = 'COMMITTED' | 'REVEALED' | 'VOIDED'

export type PublicIndex = {
  version: number
  rounds: PublicRound[]
  /** Every batch made public so far, in the order they were locked in. */
  batches: { round: number; batch: number; status: PublicBatchStatus; result: string }[]
}

export type PublicReplacement = { entryId: string; replacedBy: string; reason: string }

export type PublicResult = {
  seq: number
  round: number
  batch: number
  status: PublicBatchStatus
  /** The server sends the whole commitment (spec §5); ``poolSize`` is how many entries the batch
   * was drawn from (the projector's bowl count, the public record's bowl), and ``alternates`` how
   * many reserves it keeps for redraws. Optional: without them, those screens show none. */
  commitment: { beaconRound: number; batchSize: number; poolSize?: number; alternates?: number }
  commitmentHash: string
  beacon: { round: number; randomness: string } | null
  /** Entry IDs as they stand, after any redraws, in the locked-in order. */
  winners: string[]
  /** Single-winner redraws, in order. */
  replacements: PublicReplacement[]
  voidReason: string | null
}

const publicPath = (eventId: string) => `/public/events/${encodeURIComponent(eventId)}`

/** A request that hasn't answered in this long has stalled (venue Wi-Fi): give up and retry. */
const TIMEOUT_MS = 8000

/** The server couldn't be reached, or answered with an error. ``status`` 0 is no answer. */
export class PublicError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** The event has no public view: a wrong link. The version and the details say so; an index or
 * result that isn't there yet is an ordinary failure, retried. */
export class MissingEvent extends Error {}

/** ``MissingEvent`` for an answer that means there's no such event: a 404, or a 422 for an ID that
 * isn't one (whose validation message no page shows); otherwise ``error`` as it was. */
function missingOr(error: unknown): unknown {
  return error instanceof PublicError && (error.status === 404 || error.status === 422) ? new MissingEvent() : error
}

/** How long a whole audit bundle may take: it holds every entry's hashes, megabytes on a big event. */
const BUNDLE_TIMEOUT_MS = 60_000

type GetOptions = { headers?: Record<string, string>; cache?: RequestCache; timeout?: number }

async function get(path: string, { headers = {}, cache = 'default', timeout = TIMEOUT_MS }: GetOptions = {}): Promise<Response> {
  let response: Response
  try {
    response = await fetch(`${API_URL}${path}`, { headers, cache, signal: AbortSignal.timeout(timeout) })
  } catch {
    throw new PublicError(0, 'Glassbowl can’t be reached.')
  }
  if (!response.ok && response.status !== 304) {
    throw new PublicError(response.status, `Glassbowl answered ${response.status}.`)
  }
  return response
}

export type VersionAnswer = {
  /** The new version, or ``null`` while it's still the one known. */
  moved: PublicVersion | null
  /** The server's clock minus this one's, in milliseconds, from the ``Date`` header. */
  skew: number | null
}

/** Asks for the event's public version, sending the one ``known`` so an unchanged one is a 304. */
export async function publicVersion(eventId: string, known: number | null): Promise<VersionAnswer> {
  const headers: Record<string, string> = known === null ? {} : { 'If-None-Match': `"${known}"` }
  const sent = Date.now()
  let response: Response
  try {
    // The browser's HTTP cache would answer the version poll itself; the ETag is checked here.
    response = await get(`${publicPath(eventId)}/version`, { headers, cache: 'no-store' })
  } catch (error) {
    throw missingOr(error)
  }
  const received = Date.now()
  const date = Date.parse(response.headers.get('Date') ?? '')
  // The header has whole seconds: it was stamped somewhere in [date, date + 1 s).
  const skew = Number.isNaN(date) ? null : date + 500 - (sent + received) / 2
  const moved = response.status === 304 ? null : ((await response.json()) as PublicVersion)
  return { moved, skew }
}

/** The event's public details, for the audit page. */
export type PublicEvent = {
  name: string
  /** The event's own calendar day, ``2027-03-14``. */
  date: string | null
  timeZone: string | null
  organiser: string | null
  /** The frozen list; ``null`` until the organiser locks it in. */
  entries: { count: number; poolRoot: string; frozenAt: string } | null
  /** When the frozen list's names and private columns were deleted early, and whether the owner
   * chose to or deleted their account; ``null`` if they weren't (or only by the retention sweep,
   * which logs nothing). */
  privateDeleted: PrivateDeleted | null
  /** Whether the event has no owner any more (they deleted their account), so nobody can draw. */
  closed: boolean
  /** Whether the closure is on the record (``event.closed``): nothing is held back for its live-off
   * rounds, so their batches are published at once. False for events closed before closures were
   * logged, whose held batches stay held, and on an older server that doesn't send it. */
  released: boolean
  /** The organiser's logo for the presenter, a path on the API, on a paid plan. */
  logo: string | null
  /** Whether the presenter shows "Powered by Glassbowl" (the Free plan). */
  badge: boolean
}

/** An early deletion of a list's private columns. The reasons are the server's own. */
export type PrivateDeleted = { at: string; reason: 'owner' | 'account deleted' }

/** One entry of the frozen list: its public ID, the hash of its private columns, and its leaf
 * in the Merkle tree whose root is the list's fingerprint. */
export type PublicEntry = { id: string; privateHash: string; leafHash: string }

/** ``fresh`` skips the browser's minute-long copy: asked again because the list may have been
 * locked in since. */
/** The event's public details. Throws ``MissingEvent`` when there's no such event. */
export async function publicEvent(eventId: string, { fresh = false }: { fresh?: boolean } = {}): Promise<PublicEvent> {
  let response: Response
  try {
    response = await get(publicPath(eventId), { cache: fresh ? 'no-cache' : 'default' })
  } catch (error) {
    throw missingOr(error)
  }
  const about = (await response.json()) as PublicEvent
  return { ...about, released: about.released ?? false }
}

export const publicEntries = (eventId: string) =>
  publicView<PublicEntry[]>(`${publicPath(eventId)}/entries`)

/** Where the bundle up to audit record ``upto`` lives: it never changes, so anyone can fetch the
 * exact record a check ran on. */
export const bundleAt = (eventId: string, upto: number) =>
  `${API_URL}${publicPath(eventId)}/bundles/${upto}`

/** The latest audit bundle, everything needed to re-run every draw offline, as a file to save. It's
 * fetched rather than linked: the API is another origin, where browsers ignore ``download``. */
export async function publicBundle(eventId: string): Promise<{ blob: Blob; name: string }> {
  const response = await get(`${publicPath(eventId)}/bundle`, { timeout: BUNDLE_TIMEOUT_MS })
  // The redirect lands on ``.../bundles/<upto>``: the file is named after the record it goes up to.
  const upto = /\/bundles\/(\d+)$/.exec(response.url)?.[1]
  return { blob: await response.blob(), name: upto ? `glassbowl-${eventId}-${upto}.json` : `glassbowl-${eventId}.json` }
}

/** An index or result, by the path the server gave for it. */
export async function publicView<T>(path: string): Promise<T> {
  return (await (await get(path)).json()) as T
}
