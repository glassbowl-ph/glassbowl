/** The Glassbowl API. The session is an HttpOnly cookie the browser sends along; this code never
 * sees it. Every request carries the client header the API's CSRF guard asks for. */

export const API_URL: string = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

const CLIENT_HEADER = { 'X-Glassbowl-Client': 'web' }

export type Account = { id: string; email: string }

/** An error response: ``{"error": {"code", "message", "details"?}}``. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }

  /** The message for one field of a request the API refused as invalid, if it named it. */
  field(name: string): string | undefined {
    const fields = (this.details as { fields?: Record<string, string> } | undefined)?.fields
    return fields?.[name]
  }
}

let onSessionEnded: () => void = () => {}

/** Called when a signed-in request is refused with 401: the session expired or was signed out
 * elsewhere. The auth provider sets it to clear the account. */
export function setSessionEndedHandler(handler: () => void): void {
  onSessionEnded = handler
}

type Body = { json: unknown } | { form: FormData }

async function request<T>(method: string, path: string, body?: Body): Promise<T> {
  const headers: Record<string, string> = { ...CLIENT_HEADER }
  let payload: BodyInit | undefined
  if (body && 'json' in body) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body.json)
  } else if (body) {
    payload = body.form // the browser sets the multipart boundary
  }
  const response = await fetch(`${API_URL}${path}`, {
    method,
    credentials: 'include',
    headers,
    body: payload,
  })
  if (!response.ok) {
    if (response.status === 401 && path !== '/me' && !path.startsWith('/auth/')) onSessionEnded()
    throw errorFrom(response.status, await response.json().catch(() => null))
  }
  return response.status === 204 || response.status === 202
    ? (undefined as T)
    : ((await response.json()) as T)
}

type ValidationIssue = { loc?: (string | number)[]; msg?: string }

/** Pydantic starts a validator's own message with "Value error, ". */
const withoutPrefix = (message: string) => message.replace(/^Value error, /, '')

/** The app's errors are ``{"error": {code, message, details}}``; FastAPI's own request
 * validation answers ``{"detail": [{loc, msg}]}``, which becomes an ``invalid_input``. */
function errorFrom(status: number, body: unknown): ApiError {
  const parsed = body as { error?: { code?: string; message?: string; details?: unknown }; detail?: unknown }
  if (parsed?.error) {
    return new ApiError(
      status,
      parsed.error.code ?? 'http_error',
      parsed.error.message ?? `the server answered ${status}`,
      parsed.error.details,
    )
  }
  if (Array.isArray(parsed?.detail)) {
    const issues = parsed.detail as ValidationIssue[]
    const fields: Record<string, string> = {}
    for (const issue of issues) {
      const field = issue.loc?.filter((part) => part !== 'body').join('.') ?? ''
      if (field && issue.msg && !(field in fields)) fields[field] = withoutPrefix(issue.msg)
    }
    const first = issues[0]?.msg
    const message = Object.values(fields)[0] ?? (first === undefined ? 'That isn’t valid.' : withoutPrefix(first))
    return new ApiError(status, 'invalid_input', message, { fields })
  }
  return new ApiError(status, 'http_error', `the server answered ${status}`)
}

/** Whether the API is up and answering (it sleeps when idle and takes a while to wake). */
export async function healthy(): Promise<boolean> {
  try {
    const response = await fetch(`${API_URL}/health`)
    return response.ok
  } catch {
    return false
  }
}

/** The signed-in account, or ``null`` when signed out. */
export async function currentAccount(): Promise<Account | null> {
  try {
    return await request<Account>('GET', '/me')
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null
    throw error
  }
}

/** The signed-in account's own live free events (``GET /me``), for New event and the events list to say when
 * Free's slots are taken; ``null`` from a server that doesn't say. */
export async function liveSlots(): Promise<LiveSlots | null> {
  const me = await request<Account & { live_events?: LiveSlots | null }>('GET', '/me')
  return me.live_events ?? null
}

export const requestSignIn = (email: string) =>
  request<void>('POST', '/auth/sign-in', { json: { email } })

export const completeSignIn = (token: string) =>
  request<Account>('POST', '/auth/sign-in/complete', { json: { token } })

/** Signs in with the code from the sign-in email, as its link does. */
export const signInWithCode = (email: string, code: string) =>
  request<Account>('POST', '/auth/sign-in/code', { json: { email, code } })

export const signOut = () => request<void>('POST', '/auth/sign-out')
/** Deletes the signed-in account; ``confirm`` is its email address, typed again. */
export const deleteAccount = (confirm: string) => request<void>('DELETE', '/me', { json: { confirm } })

export type Role = 'owner' | 'operator'

export type Plan = 'FREE' | 'PASS' | 'CUSTOM'

/** What the event's plan allows. */
export type Limits = {
  entries: number
  /** ``null``: unlimited. */
  rounds: number | null
  operators: boolean
  /** Operators allowed, invited ones included; 0 when the plan allows none. */
  max_operators: number
  logo: boolean
}

/** One of the owner's free events that counts as live, and until when (ISO). */
export type LiveEvent = { name: string; live_until: string }

/** Free's live events of an owner: how many may be live at once, and which are; worked out by the server. */
export type LiveSlots = {
  /** How many free events one account may have live at once. */
  cap: number
  /** The owner's live free events (but the event asked about, if any), soonest to end first. */
  others: LiveEvent[]
}

/** Free's live events, as a free event about to be locked sees them. */
export type LiveEvents = LiveSlots & {
  /** Until when this event would count as live if it were locked now (ISO). */
  would_be_live_until: string
}

/** An event the account owns or helps run. */
export type EventSummary = {
  id: string
  name: string
  role: Role
  /** The day it happens, ``YYYY-MM-DD``, in its time zone. */
  date: string | null
  /** IANA name, e.g. ``Asia/Manila``. */
  time_zone: string | null
  /** Who runs the draw, shown publicly. */
  organiser: string | null
  /** When the entry list was locked in, or ``null`` while it's still being set up. */
  frozen_at: string | null
  pool_root: string | null
  plan: Plan
  limits: Limits
  /** How many days after the event the entries' private columns are kept. */
  retention_days: number
  /** When they were deleted, or ``null`` while they're kept. */
  private_deleted_at: string | null
  /** When they fall due for deletion while kept; ``null`` until the event has a date or a locked list. */
  private_deletion_due: string | null
  /** The presenter's logo, a path on the API (see ``apiUrl``); shown only while ``limits.logo``. */
  logo: string | null
  /** How many entries its list has, and how many rounds it has. */
  entry_count: number
  round_count: number
  /** Every round has all its winners revealed (worked out by ``GET /events`` and ``/events/{id}``). */
  finished: boolean
  /** For the owner of a free event not locked yet (from ``GET /events/{id}``, ``POST /events`` and
   * ``PATCH /events/{id}``); ``null`` otherwise. */
  live_events: LiveEvents | null
  /** A free event's Event Pass checkout while it's pending, as Polar last said (asked at most every
   * 30 seconds): ``paid`` means the pass is on its way. Only from ``GET /events/{id}``; ``null``
   * otherwise, and when there's none or Polar can't be reached. */
  pass_checkout: { status: 'open' | 'paid' } | null
}

export type EventFields = {
  name: string
  date: string | null
  time_zone: string | null
  organiser: string | null
  retention_days: number
}

const event = (id: string) => `/events/${encodeURIComponent(id)}`

/** Someone on an event: its owner, or an operator the owner added. */
export type Member = {
  account_id: string
  email: string
  role: Role
  /** Whether they have used a sign-in link yet; an invited operator may not have. */
  signed_in: boolean
  /** Whether the latest invite email to them failed to send (the invite stands). */
  invite_email_failed: boolean
}

export const listMembers = (eventId: string) => request<Member[]>('GET', `${event(eventId)}/members`)
export const inviteOperator = (eventId: string, email: string) =>
  request<Member>('POST', `${event(eventId)}/operators`, { json: { email } })
export const resendInvite = (eventId: string, accountId: string) =>
  request<Member>('POST', `${event(eventId)}/operators/${encodeURIComponent(accountId)}/invite`)
export const removeOperator = (eventId: string, accountId: string) =>
  request<void>('DELETE', `${event(eventId)}/operators/${encodeURIComponent(accountId)}`)

export const listEvents = () => request<EventSummary[]>('GET', '/events')
export const getEvent = (id: string) => request<EventSummary>('GET', event(id))
export const createEvent = (fields: EventFields) =>
  request<EventSummary>('POST', '/events', { json: fields })
/** Changes only the fields given; ``null`` clears a detail. */
export const updateEvent = (id: string, fields: Partial<EventFields>) =>
  request<EventSummary>('PATCH', event(id), { json: fields })

/** The setup steps that can offer the Event Pass; Polar sends the organiser back to the one they left. */
export type CheckoutStep = 'details' | 'check' | 'rounds' | 'lock'
/** Polar's payment page for the event's Event Pass: the browser goes there to pay. */
export const startCheckout = (id: string, step: CheckoutStep = 'check') =>
  request<{ url: string }>('POST', `${event(id)}/checkout`, { json: { step } })

/** A PNG or SVG for the presenter window, on a paid plan. */
export const uploadLogo = (id: string, file: File) =>
  request<{ url: string }>('PUT', `${event(id)}/logo`, { form: fileForm(file, {}) })
export const removeLogo = (id: string) => request<void>('DELETE', `${event(id)}/logo`)

/** A path the API answers (a logo, say) as a full URL. */
export const apiUrl = (path: string) => `${API_URL}${path}`

// --- entries ---------------------------------------------------------------------------

export type SourceFormat = 'csv' | 'xlsx' | 'txt' | 'paste'

/** What's in an uploaded file, before importing it: only the owner and operators see this. */
export type Inspection = {
  format: SourceFormat
  rows: number
  headers: string[]
  /** The first rows, private columns included. */
  preview: string[][]
  sheets: string[]
  sheet: string | null
}

export type ImportSummary = { format: SourceFormat; count: number; auto_ids: boolean }

export type Columns = { id_column: string | null; label_column: string | null; sheet: string | null }

export type EntryRow = { position: number; id: string; label: string; row: number }
export type EntryPage = { total: number; frozen: boolean; entries: EntryRow[] }

/** The duplicates a refused import reports: each ID with the rows it's on. */
export type Duplicate = { id: string; rows: number[] }

function fileForm(file: File, fields: Record<string, string | null>): FormData {
  const form = new FormData()
  form.append('file', file)
  for (const [key, value] of Object.entries(fields)) if (value) form.append(key, value)
  return form
}

export const inspectUpload = (id: string, file: File, sheet: string | null = null) =>
  request<Inspection>('POST', `${event(id)}/entries/inspect`, { form: fileForm(file, { sheet }) })

export const importUpload = (id: string, file: File, columns: Columns) =>
  request<ImportSummary>('POST', `${event(id)}/entries/import`, { form: fileForm(file, columns) })

export const importPaste = (id: string, text: string) =>
  request<ImportSummary>('POST', `${event(id)}/entries/paste`, { json: { text } })

export function listEntries(
  id: string,
  { offset = 0, limit = 100, q = '' }: { offset?: number; limit?: number; q?: string } = {},
): Promise<EntryPage> {
  const params = new URLSearchParams({ offset: String(offset), limit: String(limit) })
  if (q.trim()) params.set('q', q.trim())
  return request<EntryPage>('GET', `${event(id)}/entries?${params}`)
}

/** The ID-to-row CSV: a plain link, so the browser downloads it with the session cookie. */
export const entriesExportUrl = (id: string) => `${API_URL}${event(id)}/entries/export.csv`

/** A revealed batch's winners as CSV: a plain link, like the ID export. */
export const winnersExportUrl = (id: string, number: number, batch: number) =>
  `${API_URL}${event(id)}/rounds/${number}/batches/${batch}/winners.csv`

/** Deletes the list's private columns now, before the retention period ends (owner only). */
export const deletePrivateColumns = (id: string) =>
  request<{ entries: number }>('DELETE', `${event(id)}/entries/private`)
export const freezeEntries = (id: string) =>
  request<{ count: number; pool_root: string }>('POST', `${event(id)}/entries/freeze`)

// --- rounds ----------------------------------------------------------------------------

export type RevealMode = 'batch' | 'one'

export type RoundFields = {
  prize: string
  winners: number
  batch_size: number
  /** Fallbacks for redraws in each batch; the API defaults it to the batch size. */
  alternates: number | null
  prior_winners: 'EXCLUDE' | 'INCLUDE'
  live_view: boolean
  reveal_mode: RevealMode
}

export type Round = RoundFields & { number: number; alternates: number }

export const listRounds = (id: string) => request<Round[]>('GET', `${event(id)}/rounds`)
export const addRound = (id: string, fields: RoundFields) =>
  request<Round>('POST', `${event(id)}/rounds`, { json: fields })
export const updateRound = (id: string, number: number, fields: RoundFields) =>
  request<Round>('PUT', `${event(id)}/rounds/${number}`, { json: fields })

// --- drawing ---------------------------------------------------------------------------

export type Winner = { id: string; label: string }

export type BatchStatus = 'COMMITTED' | 'REVEALED' | 'VOIDED'

export type Batch = {
  round: number
  batch: number
  status: BatchStatus
  batch_size: number
  /** The drand round the batch is locked in to. */
  beacon_round: number
  /** When that drand round comes out; the batch is revealed just after. */
  reveal_at: string
  commitment_hash: string
  /** The batch's commitment (spec §5); the console reads its sizes for the alternates left. */
  commitment?: { poolSize: number; batchSize: number; alternates: number }
  /** The winners as they stand, after any redraws. */
  winners: Winner[]
  /** Single-winner redraws, in order. */
  replacements: { entry: Winner; replaced_by: Winner; reason: string }[]
  void_reason: string | null
}

/** ``eligible``: how many entries the round's next batch would draw from. */
export type RoundState = Round & { drawn: number; eligible: number; batches: Batch[] }

export type DrawCheck = { beacon_reachable: boolean; latest_round: number | null; latest_at: string | null }

const round = (id: string, number: number) => `${event(id)}/rounds/${number}`

export const getRoundState = (id: string, number: number) => request<RoundState>('GET', round(id, number))

/** Locks in the round's next batch; its winners come with the beacon, over the stream. */
/** ``expected``: the batch number this screen means to draw; the server refuses (409) if another
 * screen drew it meanwhile, so nothing is drawn twice. */
export const drawBatch = (id: string, number: number, expected?: number) =>
  request<Batch>('POST', `${round(id, number)}/batches`, expected ? { json: { batch: expected } } : undefined)

export const redrawWinner = (id: string, number: number, batch: number, entryId: string, reason: string) =>
  request<RoundState>('POST', `${round(id, number)}/batches/${batch}/redraws`, {
    json: { entry_id: entryId, reason },
  })

export const voidBatch = (id: string, number: number, batch: number, reason: string) =>
  request<RoundState>('POST', `${round(id, number)}/batches/${batch}/void`, { json: { reason } })

export const drawCheck = (id: string) => request<DrawCheck>('GET', `${event(id)}/draw-check`)

export const auditHead = (id: string) => request<{ seq: number; hash: string }>('GET', `${event(id)}/audit/head`)

/** The console's stream of the event's audit records, from just after record ``after``. */
export const streamUrl = (id: string, after: number) => `${API_URL}${event(id)}/stream?after=${after}`
