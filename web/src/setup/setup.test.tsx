import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { API_URL } from '../api'
import { routerAt } from '../test/router'
import { fakeApi, ok, type Replies } from '../test/fakeApi'

import { formatDayTime } from '../lib/dates'

import { POLL_MS } from './useCheckoutReturn'

const SIGNED_IN = { 'GET /health': ok({ status: 'ok' }), 'GET /me': ok({ id: 'a1', email: 'jo@example.com' }) }
const EVENT = {
  id: 'e1',
  name: 'Spring Fair',
  role: 'owner',
  date: '2027-04-12',
  time_zone: 'Asia/Manila',
  organiser: 'Parish Council',
  frozen_at: null,
  pool_root: null,
  plan: 'FREE',
  limits: { entries: 1000, rounds: 3, operators: false, logo: false },
  retention_days: 30,
  private_deleted_at: null,
  entry_count: 0,
  round_count: 0,
  private_deletion_due: '2027-05-12T16:00:00Z',
  pass_checkout: null,
}
const PASS = { ...EVENT, plan: 'PASS', limits: { entries: 3000, rounds: null, operators: true, logo: true } }
const FROZEN = { ...EVENT, frozen_at: '2027-04-01T10:00:00Z', pool_root: 'ab'.repeat(32) }
/** ``FROZEN``'s lock, as the event's clock read it. */
const LOCKED_AT = formatDayTime(FROZEN.frozen_at, FROZEN.time_zone)
const ENTRIES = {
  total: 3,
  frozen: false,
  entries: [
    { position: 0, id: 'GB-0001', label: 'Ana Cruz', row: 2, private_hash: 'h1' },
    { position: 1, id: 'GB-0002', label: 'Ben Reyes', row: 3, private_hash: 'h2' },
    { position: 2, id: 'GB-0003', label: 'Cara Lim', row: 4, private_hash: 'h3' },
  ],
}
const NO_ENTRIES = { total: 0, frozen: false, entries: [] }
const ROUND = {
  number: 1,
  prize: 'Raffle prizes',
  winners: 10,
  batch_size: 5,
  alternates: 2,
  prior_winners: 'EXCLUDE',
  live_view: true,
  reveal_mode: 'batch',
}
/** A round the three-entry list can draw: the lock refuses a round larger than the list. */
const LOCKABLE = { ...ROUND, winners: 3, batch_size: 3 }

async function open(path: string) {
  const router = await routerAt(path)
  render(<RouterProvider router={router} />)
  return router
}

const heading = (name: string) => screen.findByRole('heading', { name, level: 1 })
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name })))

beforeEach(() => {
  vi.unstubAllGlobals()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  sessionStorage.clear()
})

test('a new event is created from its details, then asks for the rounds', async () => {
  const calls = fakeApi({
    ...SIGNED_IN,
    'POST /events': ok(EVENT),
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/rounds': ok([]),
  })
  const router = await open('/events/new')
  await heading('Name your event')
  expect(screen.getByRole('navigation', { name: 'Setup steps' }).textContent).toContain('Lock in')

  await press('Continue')
  expect(screen.getByText('Give the event a name.')).toBeDefined()
  expect(calls.some((c) => c.method === 'POST')).toBe(false)

  type('Event name', ' Spring Fair ')
  type('Date', '2027-04-12')
  type('Time zone', 'Asia/Manila')
  type('Organiser shown publicly', 'Parish Council')
  expect(screen.getByLabelText('Keep names and other private columns')).toHaveProperty('value', '30')
  type('Keep names and other private columns', '7')
  await press('Continue')
  await heading('Set up the rounds')
  expect(router.state.location.pathname).toBe('/events/e1/setup/rounds')
  expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
    name: 'Spring Fair',
    date: '2027-04-12',
    time_zone: 'Asia/Manila',
    organiser: 'Parish Council',
    retention_days: 7,
  })
  expect(await screen.findByText('Spring Fair')).toBeDefined() // in the top bar
})

const ME_WITH = (others: { name: string; live_until: string }[]) =>
  ok({ id: 'a1', email: 'jo@example.com', live_events: { cap: 2, others } })

test('New event says when both of Free’s live slots are taken, before the draft gets to the lock', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /me': ME_WITH([
      { name: 'Autumn Fair', live_until: '2027-04-03T16:00:00Z' },
      { name: 'Winter Fete', live_until: '2027-04-04T16:00:00Z' },
    ]),
  })
  await open('/events/new')
  await heading('Name your event')
  const note = (await screen.findByText('2 of your 2 live events on Free in use.')).closest('.callout') as HTMLElement
  expect(note.textContent).toMatch(/Autumn Fair holds a live slot until .+\./)
  expect(note.textContent).toContain('Until a slot frees up, you can’t lock another free event. An Event Pass doesn’t use a slot.')
})

test('New event says nothing while a live slot is left', async () => {
  fakeApi({ ...SIGNED_IN, 'GET /me': ME_WITH([{ name: 'Autumn Fair', live_until: '2027-04-03T16:00:00Z' }]) })
  await open('/events/new')
  await heading('Name your event')
  await act(async () => {})
  expect(screen.queryByText(/live events on Free in use/)).toBeNull()
})

test('a field the API refuses shows its message on that field', async () => {
  fakeApi({
    ...SIGNED_IN,
    'POST /events': {
      status: 422,
      body: { detail: [{ loc: ['body', 'time_zone'], msg: 'Value error, unknown time zone', type: 'value_error' }] },
    },
  })
  await open('/events/new')
  await heading('Name your event')
  type('Event name', 'Spring Fair')
  await press('Continue')
  const zone = screen.getByLabelText('Time zone')
  expect(zone.getAttribute('aria-invalid')).toBe('true')
  expect(screen.getByText('unknown time zone')).toBeDefined()
})

test('a new date can’t be in the past, but an event already dated in the past can still be edited', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-12-23T08:00:00Z') })
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, date: '2020-01-01' }),
    'PATCH /events/e1': ({ body }) => ok({ ...EVENT, date: '2020-01-01', ...(body as object) }),
    'GET /events/e1/rounds': ok([]),
  })
  await open('/events/e1/setup/details')
  await heading('Name your event')
  const date = screen.getByLabelText('Date')
  expect(date.getAttribute('min')).toBeNull() // the saved date stands
  type('Date', '2026-12-22')
  // Today in Manila is 23 December.
  expect(date.getAttribute('min')).toBe('2026-12-23')
  expect(screen.getByText('The date can’t be in the past. Pick today or a later date.')).toBeDefined()
  await press('Continue')
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false)

  type('Date', '2020-01-01')
  type('Organiser shown publicly', 'Parish')
  await press('Continue')
  await heading('Set up the rounds')
  expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ organiser: 'Parish' })
})

test('cancelling a new event goes back to your events', async () => {
  fakeApi({ ...SIGNED_IN })
  await open('/events/new')
  await heading('Name your event')
  expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe('/events')
})

test('changing the details sends only what changed', async () => {
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'PATCH /events/e1': ok({ ...EVENT, organiser: null }),
    'GET /events/e1/rounds': ok([]),
  })
  await open('/events/e1/setup/details')
  await heading('Name your event')
  expect(screen.getByLabelText('Event name')).toHaveProperty('value', 'Spring Fair')
  type('Organiser shown publicly', '')
  await press('Continue')
  await heading('Set up the rounds')
  expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ organiser: null })
})

test('pasted lines are checked here and by the API, then lead to the ID check', async () => {
  let pasted = false
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/entries': () => ok(pasted ? ENTRIES : NO_ENTRIES),
    'GET /events/e1/entries?offset=2&limit=1': ok({ ...ENTRIES, entries: [ENTRIES.entries[2]] }),
    'POST /events/e1/entries/paste': ({ body }) => {
      if ((body as { text: string }).text.includes('bad')) {
        return { status: 422, body: { error: { code: 'invalid_input', message: 'line 2 is longer than 200 characters' } } }
      }
      pasted = true
      return ok({ format: 'paste', count: 3, auto_ids: true })
    },
  })
  const router = await open('/events/e1/setup/entries')
  await heading('Add your entries')

  await press('Continue')
  expect(screen.getByText('Add a file or paste your entries first.')).toBeDefined()

  type('Or paste up to 1,000 lines', Array.from({ length: 1001 }, (_, i) => `Person ${i}`).join('\n'))
  expect(screen.getByText('More than 1,000 lines: paste up to 1,000, or upload a file.')).toBeDefined()

  type('Or paste up to 1,000 lines', 'Ana\nbad')
  await press('Continue')
  expect(screen.getByText('Line 2 is longer than 200 characters.')).toBeDefined()

  type('Or paste up to 1,000 lines', 'Ana Cruz\nBen Reyes\nCara Lim')
  expect(screen.getByText(/IDs GB-0001 to GB-0003 are given automatically/)).toBeDefined()
  await press('Continue')
  await heading('Check the IDs')
  expect(router.state.location.pathname).toBe('/events/e1/setup/check')
  expect(calls.filter((c) => c.path.endsWith('/paste')).at(-1)?.body).toEqual({ text: 'Ana Cruz\nBen Reyes\nCara Lim' })

  await screen.findByText('Ben Reyes')
  await screen.findByText((_, element) => element?.className === 'stat__value' && element.textContent === 'GB-0001 to GB-0003')
  expect(screen.getByText('In file order')).toBeDefined()
  expect(screen.getByText('Showing 3 of 3')).toBeDefined()
  expect(screen.getByRole('link', { name: 'Download the ID list' }).getAttribute('href')).toBe(
    `${API_URL}/events/e1/entries/export.csv`,
  )
})

test('an Event Pass bought mid-setup raises the paste limit on the entries step', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  let gets = 0
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': () => ok(++gets <= 2 ? EVENT : PASS), // the webhook lands on the third look
    'GET /events/e1/entries': ok(NO_ENTRIES),
  })
  await open('/events/e1/setup/entries?checkout=done')
  expect(await screen.findByLabelText('Or paste up to 1,000 lines')).toBeDefined()

  for (const _ of [1, 2]) await act(async () => vi.advanceTimersByTimeAsync(POLL_MS))
  expect(await screen.findByLabelText('Or paste up to 3,000 lines')).toBeDefined()
  expect(screen.getByText('0 / 3,000 lines · One entry per line. IDs are given automatically. Your list has its own IDs? Upload a file.')).toBeDefined()
})

test('while a file is read and a paste imports, the drop zone and Continue look busy and say what’s happening', async () => {
  let answerInspect: (reply: Response) => void = () => {}
  let answerPaste: (reply: Response) => void = () => {}
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok(EVENT), 'GET /events/e1/entries': ok(NO_ENTRIES) })
  const answer = globalThis.fetch
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    url.endsWith('/entries/inspect')
      ? new Promise<Response>((resolve) => (answerInspect = resolve))
      : url.endsWith('/entries/paste')
        ? new Promise<Response>((resolve) => (answerPaste = resolve))
        : answer(url, init),
  )
  await open('/events/e1/setup/entries')
  await heading('Add your entries')

  const file = new File(['Ticket\n'], 'list.csv', { type: 'text/csv' })
  await act(async () => fireEvent.change(screen.getByLabelText('Choose a file'), { target: { files: [file] } }))
  const zone = screen.getByText('Reading list.csv…').closest('.dropzone') as HTMLElement
  expect(zone.getAttribute('aria-busy')).toBe('true')
  expect(screen.getByText('Reading list.csv…').getAttribute('role')).toBe('status')
  expect(screen.getByRole('button', { name: 'Continue' }).getAttribute('aria-busy')).toBe('true')
  const refused = { error: { code: 'invalid_input', message: 'this file is empty' } }
  await act(async () => answerInspect(new Response(JSON.stringify(refused), { status: 422 })))
  expect(screen.getByText('Drop a file here, or choose one')).toBeDefined()
  expect(zone.getAttribute('aria-busy')).toBeNull()

  type('Or paste up to 1,000 lines', 'Ana Cruz\nBen Reyes\nCara Lim')
  await press('Continue')
  const importing = screen.getByRole('button', { name: 'Importing 3 entries…' })
  expect(importing.getAttribute('aria-busy')).toBe('true')
  const failed = { error: { code: 'invalid_input', message: 'line 2 is longer than 200 characters' } }
  await act(async () => answerPaste(new Response(JSON.stringify(failed), { status: 422 })))
  expect(screen.getByRole('button', { name: 'Continue' }).getAttribute('aria-busy')).toBeNull()
})

test('an uploaded file has its columns chosen, and blank and duplicate IDs are listed with their rows', async () => {
  let attempt = 0
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/entries': ok(ENTRIES),
    'POST /events/e1/entries/inspect': ok({
      format: 'csv',
      rows: 3,
      headers: ['Ticket', 'Full name', 'Email'],
      preview: [
        ['T1', 'Ana Cruz', 'ana@example.com'],
        ['T2', 'Ben Reyes', 'ben@example.com'],
        ['T1', 'Cara Lim', 'cara@example.com'],
      ],
      sheets: [],
      sheet: null,
    }),
    'POST /events/e1/entries/import': () =>
      ++attempt === 1
        ? {
            status: 422,
            body: {
              error: {
                code: 'missing_ids',
                message: 'row 63 has no ID (counting the header as row 1), and 1 ID repeats',
                details: { rows: [63], duplicates: [{ id: 'T1', rows: [2, 4] }] },
              },
            },
          }
        : attempt === 2
        ? {
            status: 422,
            body: {
              error: {
                code: 'duplicate_ids',
                message: 'duplicate IDs: T1 (rows 2, 4)',
                details: { duplicates: [{ id: 'T1', rows: [2, 4] }] },
              },
            },
          }
        : ok({ format: 'csv', count: 3, auto_ids: true }),
  })
  await open('/events/e1/setup/entries')
  await heading('Add your entries')
  await screen.findByText(/3 entries are loaded already/)

  const file = new File(['Ticket,Full name,Email\n'], 'staff.csv', { type: 'text/csv' })
  await act(async () => fireEvent.change(screen.getByLabelText('Choose a file'), { target: { files: [file] } }))
  await heading('Choose what people see')
  const inspected = calls.find((c) => c.path.endsWith('/inspect'))?.body as { file: File } | undefined
  expect(inspected?.file.name).toBe('staff.csv')
  expect(screen.getByText(/staff\.csv · 3 rows/)).toBeDefined()
  expect(screen.getByLabelText('Public ID column')).toHaveProperty('value', 'Ticket')
  expect(screen.getByLabelText('Name shown on screen')).toHaveProperty('value', 'Full name')
  const headers = screen.getAllByRole('columnheader').map((th) => th.textContent)
  expect(headers).toEqual(['TicketPublic ID', 'Full nameShown', 'EmailPrivate'])

  await press('Continue')
  const missing = await screen.findByText(/Row 63 has no ID \(counting the header as row 1\)/)
  expect(missing.textContent).toContain('choose “None: give IDs GB-0001 to GB-0003” to number the rows')
  expect(missing.closest('[role=alert]')?.textContent).toContain('also appear more than once')
  expect(missing.closest('[role=alert]')?.textContent).toContain('T1 on rows 2, 4')

  await press('Continue')
  const problem = await screen.findByText(/Some IDs appear more than once/)
  expect(problem.closest('[role=alert]')?.textContent).toContain('T1 on rows 2, 4')

  type('Public ID column', '')
  expect(screen.getAllByRole('columnheader')[0].textContent).toBe('ID (new)Public ID')
  expect(screen.getAllByRole('cell')[0].textContent).toBe('GB-0001')
  await press('Continue')
  await heading('Check the IDs')
  expect(calls.filter((c) => c.path.endsWith('/import')).at(-1)?.body).toMatchObject({ label_column: 'Full name' })
  expect(calls.filter((c) => c.path.endsWith('/import')).at(-1)?.body).not.toHaveProperty('id_column')
})

test('the upload box names the event’s plan, and a file over it is flagged at the columns step', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(PASS),
    'GET /events/e1/entries': ok(NO_ENTRIES),
    'POST /events/e1/entries/inspect': ok({
      format: 'csv',
      rows: 3001,
      headers: ['Ticket'],
      preview: [['T1']],
      sheets: [],
      sheet: null,
    }),
  })
  await open('/events/e1/setup/entries')
  await heading('Add your entries')
  expect(screen.getByText(/Event Pass: up to 3,000 entries/)).toBeDefined()
  expect(screen.getByLabelText('Or paste up to 3,000 lines')).toBeDefined()

  const file = new File(['Ticket\n'], 'entries-3001.csv', { type: 'text/csv' })
  await act(async () => fireEvent.change(screen.getByLabelText('Choose a file'), { target: { files: [file] } }))
  await heading('Choose what people see')
  expect(screen.getByText(/entries-3001\.csv · 3,001 rows/)).toBeDefined()
  expect(
    screen.getByText(
      'This file has 3,001 rows, more than the 3,000 entries Event Pass covers. The Event Pass, up to 3,000 entries, is the largest plan for now: you can import this one, but you’ll need a smaller list to get past Check IDs.',
    ),
  ).toBeDefined()
})

test('a public ID column that looks like it holds people’s details is warned about', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/entries': ok(NO_ENTRIES),
    'POST /events/e1/entries/inspect': ok({
      format: 'csv',
      rows: 2,
      headers: ['Code', 'Contact', 'Full name'],
      preview: [
        ['A-17', 'ana@example.com', 'Ana Cruz'],
        ['B-04', '+63 917 555 0101', 'Ben Reyes'],
      ],
      sheets: [],
      sheet: null,
    }),
  })
  await open('/events/e1/setup/entries')
  await heading('Add your entries')
  const file = new File(['Code,Contact,Full name\n'], 'list.csv', { type: 'text/csv' })
  await act(async () => fireEvent.change(screen.getByLabelText('Choose a file'), { target: { files: [file] } }))
  await heading('Choose what people see')
  const warning = /looks like it holds names, emails or phone numbers/

  type('Public ID column', 'Code')
  expect(screen.queryByText(warning)).toBeNull()
  type('Public ID column', 'Contact') // emails and phone numbers in its values
  expect(screen.getByText(warning).textContent).toContain('“Contact”')
  type('Public ID column', 'Full name') // its header
  expect(screen.getByText(warning)).toBeDefined()
  type('Public ID column', '')
  expect(screen.queryByText(warning)).toBeNull()
})

const FILE_NOT_KEPT = 'Choosing columns needs the file, and we don’t keep it once you leave this step or reload the page. Choose it again.'

test('the columns step without a file goes back to the entries step, which says why', async () => {
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok(EVENT), 'GET /events/e1/entries': ok(ENTRIES) })
  const router = await open('/events/e1/setup/columns')
  await heading('Add your entries')
  expect(router.state.location.pathname).toBe('/events/e1/setup/entries')
  const note = screen.getByText(FILE_NOT_KEPT).closest('.callout')
  expect(note?.getAttribute('role')).toBe('status')
  // Said once: the history entry forgets it, so a reload or Back won't say it again.
  await waitFor(() => expect(router.state.location.state).toBeNull())
  expect(screen.getByText(FILE_NOT_KEPT)).toBeDefined()
})

test('rounds are added and edited, checked in the browser, with the API’s field errors shown', async () => {
  let refuse = true
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/rounds': ok([]),
    'POST /events/e1/rounds': ({ body }) => {
      if (refuse) {
        refuse = false
        return { status: 422, body: { detail: [{ loc: ['body', 'alternates'], msg: 'Value error, Reserves can be at most 20,000.' }] } }
      }
      return ok({ ...ROUND, ...(body as object), alternates: 2 })
    },
    'PUT /events/e1/rounds/1': ({ body }) => ok({ ...ROUND, ...(body as object), alternates: 2 }),
    'GET /events/e1/entries': ok(ENTRIES),
  })
  const router = await open('/events/e1/setup/rounds')
  await heading('Set up the rounds')
  // SPEC's words for the beacon's number.
  screen.getByText('A round is one prize category. Its winners are drawn in batches, each locked in before its public random number exists.')
  await screen.findByRole('group', { name: 'Round 1' })
  // A first round has no earlier winners to leave out, and nothing to cancel back to.
  expect(screen.queryByRole('switch', { name: 'Leave out winners of earlier rounds' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()

  // Continue saves the open round, so it checks it first: an empty prize stays here, said under the field.
  await press('Continue')
  expect(screen.getByText('Name the prize.')).toBeDefined()
  expect(router.state.location.pathname).toBe('/events/e1/setup/rounds')
  expect(calls.some((c) => c.method === 'POST')).toBe(false)

  // The numbers are checked before anything is sent, each under its own field.
  type('Per batch', '20')
  type('Reserves per batch', '-1')
  await press('Save round')
  expect(screen.getByText('Name the prize.')).toBeDefined()
  expect(screen.getByLabelText('Per batch').getAttribute('aria-invalid')).toBe('true')
  expect(screen.getByText('Per batch can’t be more than the winners.')).toBeDefined()
  expect(screen.getByText('Reserves must be a whole number, 0 or more.')).toBeDefined()
  type('Winners', '')
  expect(screen.getByText('Winners must be a whole number, at least 1.')).toBeDefined()
  expect(calls.some((c) => c.method === 'POST')).toBe(false)

  // What the server still refuses shows under its field too.
  type('Prize', 'Raffle prizes')
  type('Winners', '10')
  type('Per batch', '5')
  type('Reserves per batch', '2')
  await press('Save round')
  expect(screen.getByLabelText('Reserves per batch').getAttribute('aria-invalid')).toBe('true')
  expect(screen.getByText('Reserves can be at most 20,000.')).toBeDefined()

  // Enter in a field saves the round rather than continuing the step.
  fireEvent.click(screen.getByLabelText('One at a time'))
  await act(async () => fireEvent.keyDown(screen.getByLabelText('Reserves per batch'), { key: 'Enter' }))
  expect(calls.filter((c) => c.method === 'POST').at(-1)?.body).toEqual({
    prize: 'Raffle prizes',
    winners: 10,
    batch_size: 5,
    alternates: 2,
    prior_winners: 'EXCLUDE',
    live_view: true,
    reveal_mode: 'one',
  })
  await screen.findByText('10 winners · batches of 5 · 2 reserves per batch · one at a time on screen')
  // The editor is gone, so focus goes to the saved round, not to the page.
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Round 1 · Raffle prizes' }))

  await press('Edit round 1')
  expect(document.activeElement).toBe(screen.getByLabelText('Prize'))
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDefined()
  fireEvent.click(screen.getByRole('switch', { name: 'Publish each batch as it’s drawn' }))
  await press('Save round')
  expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ live_view: false })
  await screen.findByText(/results held until the round is drawn/)

  await press('Continue')
  await heading('Add your entries')
  expect(router.state.location.pathname).toBe('/events/e1/setup/entries')
})

test('Continue saves the round being edited, then goes on to the entries', async () => {
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/rounds': ok([ROUND]),
    'POST /events/e1/rounds': ({ body }) => ok({ ...ROUND, ...(body as object), number: 2 }),
    'GET /events/e1/entries': ok(ENTRIES),
  })
  const router = await open('/events/e1/setup/rounds')
  await screen.findByRole('heading', { name: 'Round 1 · Raffle prizes' })
  await press('Add a round')
  expect(document.activeElement).toBe(screen.getByLabelText('Prize'))
  type('Prize', 'Grand hamper')
  await press('Continue')
  await heading('Add your entries')
  expect(router.state.location.pathname).toBe('/events/e1/setup/entries')
  expect(calls.filter((c) => c.method === 'POST').at(-1)?.body).toMatchObject({ prize: 'Grand hamper' })
})

test('Continue pressed while Save round is on its way adds the round once', async () => {
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/rounds': ok([ROUND]),
    'POST /events/e1/rounds': ({ body }) => ok({ ...ROUND, ...(body as object), number: 2 }),
    'GET /events/e1/entries': ok(ENTRIES),
  })
  // Holds the round's POST until ``release``, so Continue comes while it's still out.
  const fetchNow = globalThis.fetch
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (init.method === 'POST' && url.endsWith('/events/e1/rounds')) await held
    return fetchNow(url, init)
  })
  const router = await open('/events/e1/setup/rounds')
  await screen.findByRole('heading', { name: 'Round 1 · Raffle prizes' })
  await press('Add a round')
  type('Prize', 'Grand hamper')
  await press('Save round')
  await press('Continue')
  await act(async () => release())
  await heading('Add your entries')
  expect(router.state.location.pathname).toBe('/events/e1/setup/entries')
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1)
})

test('locking in needs the box ticked, then the list is read-only', async () => {
  let frozen = false
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': () => ok(frozen ? FROZEN : EVENT),
    'GET /events/e1/rounds': ok([LOCKABLE]),
    'GET /events/e1/entries': ok(ENTRIES),
    'GET /events/e1/entries?offset=2&limit=1': ok({ ...ENTRIES, entries: [ENTRIES.entries[2]] }),
    'POST /events/e1/entries/freeze': () => {
      frozen = true
      return ok({ count: 3, pool_root: FROZEN.pool_root })
    },
  })
  const router = await open('/events/e1/setup/lock')
  await heading('Lock in the list')
  await screen.findByText('3 · IDs GB-0001 to GB-0003 · no duplicates')
  expect(screen.getByText('Spring Fair · Mon 12 Apr 2027')).toBeDefined()
  expect(screen.getByText('Raffle prizes · 3 winners')).toBeDefined()

  const lock = screen.getByRole('button', { name: 'Lock in the list' })
  expect(lock).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByLabelText('I’ve checked the list. Lock it in.'))
  expect(lock).toHaveProperty('disabled', false)
  await press('Lock in the list')

  await screen.findByText('List locked in')
  expect(router.state.location.pathname).toBe('/events/e1')
  expect(document.querySelector('.chip__value')?.textContent).toBe('abababab…abab')
  // The lock step is gone, so focus goes to the note that says it's done, not to the page.
  const note = screen.getByText(/List locked in at/).closest('.callout') as HTMLElement
  expect(note.getAttribute('role')).toBe('status')
  expect(note.textContent).toContain(`List locked in at ${LOCKED_AT}. Its fingerprint abababab…abab is now public.`)
  expect(document.activeElement).toBe(note)
  // Said once: the history entry forgets it, so a reload or Back won't say it again.
  await waitFor(() => expect(router.state.location.state).toBeNull())
  fireEvent.click(within(note).getByRole('button', { name: 'Dismiss' }))
  expect(screen.queryByText(/List locked in at/)).toBeNull()
  fireEvent.click(screen.getByRole('link', { name: 'Entries' }))
  await screen.findByText('Ben Reyes')
  expect(screen.queryByRole('button', { name: /Edit|Save|Add/ })).toBeNull()
  expect(screen.queryByRole('textbox', { name: /paste/i })).toBeNull()

  // The setup steps are closed once it's locked in.
  cleanup()
  const again = await open('/events/e1/setup/entries')
  await screen.findByText('List locked in')
  expect(again.state.location.pathname).toBe('/events/e1')
})

const OPERATING = { ...PASS, role: 'operator' }

test('an operator sets the event up too, from the step to do next', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...OPERATING, entry_count: 3 }),
    'GET /events/e1/rounds': ok([ROUND]),
    'GET /events/e1/entries': ok(ENTRIES),
  })
  const router = await open('/events/e1')
  await heading('Lock in the list')
  expect(router.state.location.pathname).toBe('/events/e1/setup/lock')
  expect(screen.getByRole('button', { name: 'Lock in the list' })).toBeDefined()
  for (const step of ['rounds', 'entries', 'check'] as const) {
    cleanup()
    const at = await open(`/events/e1/setup/${step}`)
    await screen.findByRole('navigation', { name: 'Setup steps' })
    expect(at.state.location.pathname).toBe(`/events/e1/setup/${step}`)
  }
  expect(screen.getByRole('link', { name: 'Download the ID list' })).toBeDefined()
})

test('your events offer Continue setup on an event you operate, as on one you own', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events': ok([EVENT, { ...OPERATING, id: 'e2', name: 'Autumn Fair' }]),
  })
  await open('/events')
  await heading('Your events')
  const links = await screen.findAllByRole('link', { name: 'Continue setup' })
  expect(links.map((link) => link.getAttribute('href'))).toEqual(['/events/e1', '/events/e2'])
})

test('an operator sees the event’s details read-only, and Continue goes on to the rounds', async () => {
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(OPERATING),
    'GET /events/e1/rounds': ok([ROUND]),
  })
  const router = await open('/events/e1/setup/details')
  await heading('The event')
  expect(screen.getByText('Only the event’s owner can change these details. You can set up the rounds and the list.')).toBeDefined()
  expect(screen.getByText('Parish Council')).toBeDefined()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByText(/logo/i)).toBeNull()
  await press('Continue')
  await heading('Set up the rounds')
  expect(router.state.location.pathname).toBe('/events/e1/setup/rounds')
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false)
})

test('an operator over the plan is told only the owner can buy the Event Pass', async () => {
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, role: 'operator' }), // a pass refunded back to Free keeps its operators
    'GET /events/e1/entries': ok(listOf(1500)),
  })
  await open('/events/e1/setup/check')
  const callout = await screen.findByRole('region', { name: /This list has 1,500 entries/ })
  expect(within(callout).getByText('Only the event’s owner can buy an Event Pass.')).toBeDefined()
  expect(within(callout).queryByRole('button', { name: /Buy Event Pass/ })).toBeNull()
  expect(screen.getByText('Ask the owner for an Event Pass, or use a smaller list to continue.')).toBeDefined()
  expect(calls.some((c) => c.path.endsWith('/checkout'))).toBe(false)
})

test('an owner opening an event still being set up goes to the next step to do', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/rounds': ok([]),
    'GET /events/e1/entries': ok(ENTRIES),
  })
  const router = await open('/events/e1')
  await heading('Set up the rounds')
  expect(router.state.location.pathname).toBe('/events/e1/setup/rounds')
})

test('Continue setup resumes at the entries once there are rounds, then at the lock once there are entries', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/rounds': ok([ROUND]),
    'GET /events/e1/entries': ok(NO_ENTRIES),
  })
  const router = await open('/events/e1')
  await heading('Add your entries')
  expect(router.state.location.pathname).toBe('/events/e1/setup/entries')
  cleanup()

  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, entry_count: 3 }),
    'GET /events/e1/rounds': ok([ROUND]),
    'GET /events/e1/entries': ok(ENTRIES),
  })
  const second = await open('/events/e1')
  await heading('Lock in the list')
  expect(second.state.location.pathname).toBe('/events/e1/setup/lock')
})

test('the event page’s Rounds drawn shows a pip per batch for each round, with its words beside them', async () => {
  const batch = (round: number, number: number, status: string, size: number) => ({
    round,
    batch: number,
    status,
    batch_size: size,
    beacon_round: 24815000 + number,
    reveal_at: '2027-04-12T05:00:00Z',
    commitment_hash: 'aa'.repeat(32),
    winners: [],
    replacements: [],
    void_reason: status === 'VOIDED' ? 'BeaconUnavailable' : null,
  })
  const doors = { ...ROUND, number: 2, prize: 'Door prizes', winners: 12, batch_size: 3 }
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(FROZEN),
    'GET /events/e1/rounds': ok([ROUND, doors]),
    'GET /events/e1/entries': ok(ENTRIES),
    'GET /events/e1/rounds/1': ok({ ...ROUND, drawn: 10, eligible: 3, batches: [batch(1, 1, 'REVEALED', 5), batch(1, 2, 'REVEALED', 5)] }),
    'GET /events/e1/rounds/2': ok({
      ...doors,
      drawn: 3,
      eligible: 3,
      batches: [batch(2, 1, 'REVEALED', 3), batch(2, 2, 'VOIDED', 3)],
    }),
  })
  await open('/events/e1')
  const rows = await screen.findAllByText(/^Round \d · /, { selector: '.event-rounds-progress__name' })
  const pips = (row: HTMLElement) =>
    [...(row.parentElement?.querySelectorAll('.pip') ?? [])].map((pip) => pip.className.replace('pip pip--', ''))
  const label = (row: HTMLElement) => row.parentElement?.querySelector('.pips__label')?.textContent
  expect(pips(rows[0])).toEqual(['drawn', 'drawn'])
  expect(label(rows[0])).toBe('10 winners · complete')
  // The set-aside batch takes no place: the batch drawn again does.
  expect(pips(rows[1])).toEqual(['drawn', 'now', 'next', 'next'])
  expect(label(rows[1])).toBe('Batch 1 of 4 · drawn · 1 set aside')
})

test('the event page says when private columns are deleted, and when they were', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...FROZEN, retention_days: 14, private_deletion_due: '2027-04-26T16:00:00Z' }),
    'GET /events/e1/rounds': ok([ROUND]),
    'GET /events/e1/entries': ok(ENTRIES),
  })
  await open('/events/e1?tab=entries')
  // Midnight in Manila is 16:00 UTC the day before.
  await screen.findByText(
    'Names and other private columns are deleted on 27 April 2027, 14 days after the event. IDs, fingerprints and the record stay.',
  )
  cleanup()

  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...FROZEN, private_deleted_at: '2027-05-12T16:30:00Z', private_deletion_due: null }),
    'GET /events/e1/rounds': ok([ROUND]),
    'GET /events/e1/entries': ok(ENTRIES),
  })
  await open('/events/e1?tab=entries')
  // 16:30 UTC is past midnight in Manila: the day is the event's.
  await screen.findByText('Names and other private columns were deleted on 13 May 2027. Entries show their IDs.')
})

test('the owner can delete the private columns now, after confirming', async () => {
  let deleted = false
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': () =>
      ok({
        ...FROZEN,
        entry_count: 3,
        ...(deleted ? { private_deleted_at: '2027-04-20T08:00:00Z', private_deletion_due: null } : {}),
      }),
    'GET /events/e1/rounds': ok([ROUND]),
    'GET /events/e1/entries': () =>
      ok(deleted ? { ...ENTRIES, entries: ENTRIES.entries.map((e) => ({ ...e, label: null })) } : ENTRIES),
    'DELETE /events/e1/entries/private': () => {
      deleted = true
      return ok({ entries: 3 })
    },
  })
  await open('/events/e1?tab=entries')
  await screen.findByText('Ana Cruz')
  expect(screen.getByRole('columnheader', { name: 'Name' })).toBeDefined()
  expect(screen.getByPlaceholderText('Search by ID or name')).toBeDefined()
  fireEvent.click(await screen.findByRole('button', { name: 'Delete private data now' }))
  const dialog = screen.getByRole('dialog', { name: 'Delete the private data now?' })
  expect(dialog.textContent).toContain('deleted for good, for all 3 entries.')
  expect(dialog.textContent).toContain('It shows the date and that the owner deleted the private data')
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete private data' })))

  expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1)
  // Confirmed at the top, above the table, with focus: the button that opened the dialog is gone.
  const note = screen.getByText(/^Names and private columns deleted for 3 entries\./).closest('[role="status"]')!
  expect(note.textContent).toBe(
    'Names and private columns deleted for 3 entries. IDs and fingerprints are unchanged, so every draw still checks.',
  )
  expect(document.activeElement).toBe(note)
  expect(note.compareDocumentPosition(screen.getByRole('table')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  await screen.findByText('Names and other private columns were deleted on 20 April 2027. Entries show their IDs.')
  expect(screen.queryByRole('button', { name: 'Delete private data now' })).toBeNull()
  // The table loads again, without the names, and searches by ID.
  await waitFor(() => expect(screen.queryByText('Ana Cruz')).toBeNull())
  expect(screen.queryByRole('columnheader', { name: 'Name' })).toBeNull()
  expect(screen.getByPlaceholderText('Search by ID')).toBeDefined()
  expect(document.activeElement).toBe(note)
  expect(note.classList).toContain('callout--success')

  // Reopening the tab shows the note again, but leaves focus where the person put it.
  fireEvent.click(screen.getByRole('link', { name: 'Overview' }))
  const entriesTab = screen.getByRole('link', { name: 'Entries' })
  entriesTab.focus()
  fireEvent.click(entriesTab)
  await screen.findByText(/^Names and private columns deleted for 3 entries\./)
  expect(document.activeElement).toBe(entriesTab)
})

test('an owner isn’t offered to delete the private columns of an empty list', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(FROZEN),
    'GET /events/e1/rounds': ok([ROUND]),
    'GET /events/e1/entries': ok(NO_ENTRIES),
  })
  await open('/events/e1?tab=entries')
  await screen.findByText(/Names and other private columns are deleted on/)
  expect(screen.queryByRole('button', { name: 'Delete private data now' })).toBeNull()
})

test('an operator sees when private columns go, but can’t delete them', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...FROZEN, role: 'operator', entry_count: 3 }),
    'GET /events/e1/rounds': ok([ROUND]),
    'GET /events/e1/entries': ok(ENTRIES),
  })
  await open('/events/e1?tab=entries')
  await screen.findByText(/Names and other private columns are deleted on/)
  expect(screen.queryByRole('button', { name: 'Delete private data now' })).toBeNull()
  expect(screen.getByText('Only the owner can delete these early.')).toBeDefined()
})

test('a shorter retention that deletes the names at once has to be confirmed', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-05-01T00:00:00Z')) // the names are due on 12 May
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'PATCH /events/e1': ok({ ...EVENT, retention_days: 7 }),
    'GET /events/e1/rounds': ok([]),
  })
  await open('/events/e1/setup/details')
  await heading('Name your event')
  type('Keep names and other private columns', '14') // due 28 April: already past
  await press('Continue')
  expect(screen.getByText(/will be deleted within the hour, for good/)).toBeDefined()
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false)
  await press('Continue')
  await heading('Set up the rounds')
  expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ retention_days: 14 })
})

test('a shorter retention still in the future saves at once', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-04-15T00:00:00Z')) // 7 days: due 19 April
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'PATCH /events/e1': ok({ ...EVENT, retention_days: 14 }),
    'GET /events/e1/rounds': ok([]),
  })
  await open('/events/e1/setup/details')
  await heading('Name your event')
  type('Keep names and other private columns', '7')
  await press('Continue')
  expect(screen.queryByText(/within the hour/)).toBeNull()
  await heading('Set up the rounds')
  expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ retention_days: 7 })
})

test('the retention setting can’t change once the columns are gone', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, private_deleted_at: '2027-05-12T16:30:00Z' }),
    'GET /events/e1/entries': ok(NO_ENTRIES),
  })
  await open('/events/e1/setup/details')
  await heading('Name your event')
  expect(screen.getByLabelText('Keep names and other private columns')).toHaveProperty('disabled', true)
})

test('searching the list asks the API', async () => {
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(FROZEN),
    'GET /events/e1/rounds': ok([ROUND]),
    'GET /events/e1/entries': ({ path }) =>
      ok(path.includes('q=ben') ? { ...ENTRIES, total: 1, entries: [ENTRIES.entries[1]] } : ENTRIES),
  })
  await open('/events/e1?tab=entries')
  await screen.findByText('Cara Lim')
  type('Search entries', 'ben')
  await screen.findByText('Showing 1 of 1 matching “ben”')
  expect(calls.some((c) => c.path.includes('q=ben'))).toBe(true)
  expect(screen.queryByText('Cara Lim')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull() // only when nothing matches
})

test('a search that finds nothing offers Clear search, which empties it, refocuses it and shows the list again', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/rounds': ok([LOCKABLE]),
    'GET /events/e1/entries': ({ path }) => ok(path.includes('q=zed') ? { ...ENTRIES, total: 0, entries: [] } : ENTRIES),
  })
  await open('/events/e1/setup/check')
  await screen.findByText('Cara Lim')
  type('Search entries', 'zed')
  await screen.findByText('No entries match “zed”.')
  await press('Clear search')
  const box = screen.getByLabelText('Search entries')
  expect(box).toHaveProperty('value', '')
  expect(document.activeElement).toBe(box)
  await screen.findByText('Cara Lim')
  expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
})

const listOf = (total: number) => ({ ...ENTRIES, total })

test('a list over the free plan offers the Event Pass, paid on Polar’s page', async () => {
  const assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, assign })
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/entries': ok(listOf(1500)),
    'POST /events/e1/checkout': ok({ url: 'https://sandbox.polar.sh/checkout/polar_c_test_1' }),
  })
  await open('/events/e1/setup/check')
  await heading('Check the IDs')

  const callout = await screen.findByRole('region', { name: /This list has 1,500 entries\. Free covers up to 1,000\./ })
  expect(within(callout).getByText(/up to 3,000 entries for \$9/)).toBeDefined()
  expect(screen.getByText('Over the Free limit of 1,000')).toBeDefined()
  expect(screen.getByRole('button', { name: 'Continue' })).toHaveProperty('disabled', true)
  expect(screen.getByText('Buy an Event Pass or use a smaller list to continue.')).toBeDefined()
  expect(within(callout).getByRole('link', { name: 'Use a different file' }).getAttribute('href')).toBe(
    '/events/e1/setup/entries',
  )

  await press('Buy Event Pass · $9')
  expect(calls.some((c) => c.method === 'POST' && c.path === '/events/e1/checkout')).toBe(true)
  expect(assign).toHaveBeenCalledWith('https://sandbox.polar.sh/checkout/polar_c_test_1')
})

test('a list over the Event Pass hears it is the largest plan, with nothing to buy or contact', async () => {
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok(EVENT), 'GET /events/e1/entries': ok(listOf(3001)) })
  await open('/events/e1/setup/check')
  const callout = await screen.findByRole('region', {
    name: '3,001 entries is more than any plan covers yet (up to 3,000).',
  })
  expect(callout.querySelector('.ticket__stub')).toBeNull() // no Event Pass to tear off

  expect(within(callout).queryByRole('button', { name: /Buy Event Pass/ })).toBeNull()
  expect(within(callout).queryByRole('link', { name: /Contact/ })).toBeNull()
  expect(callout.textContent).toContain('The Event Pass, up to 3,000 entries, is the largest plan for now')
  expect(callout.textContent).not.toMatch(/quote|@/)
  expect(within(callout).getByRole('link', { name: 'Use a different file' })).toBeDefined()
  expect(screen.getByText('Use a smaller list to continue.')).toBeDefined()
})

test('a list within the plan has no upgrade prompt', async () => {
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok(EVENT), 'GET /events/e1/entries': ok(ENTRIES) })
  await open('/events/e1/setup/check')
  await screen.findByText('Free plan: up to 1,000')
  expect(screen.queryByRole('region', { name: /This list has/ })).toBeNull()
  expect(screen.getByRole('button', { name: 'Continue' })).toHaveProperty('disabled', false)
})

test('Check IDs warns about a round larger than the list, with a way back to the rounds', async () => {
  const third = { ...LOCKABLE, number: 2, prize: 'Hampers', winners: 1, batch_size: 1 }
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok(EVENT), 'GET /events/e1/entries': ok(ENTRIES), 'GET /events/e1/rounds': ok([ROUND, third]) })
  await open('/events/e1/setup/check')

  const warnings = await screen.findAllByText(/^Round \d · .+ asks for/)

  expect(warnings.map((warning) => warning.closest('.callout')?.textContent)).toEqual([
    'Round 1 · Raffle prizes asks for 10 winners, but the list has 3 entries. Edit rounds',
    'Round 2 · Hampers asks for 1 winner, but no entries are left once earlier rounds’ 10 winners are left out. Edit rounds',
  ])
  expect(screen.getAllByRole('link', { name: 'Edit rounds' })[0].getAttribute('href')).toBe('/events/e1/setup/rounds')
  expect(screen.getByRole('button', { name: 'Continue' })).toHaveProperty('disabled', false)
})

test('Check IDs says nothing about rounds while the list is empty', async () => {
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok(EVENT), 'GET /events/e1/entries': ok(NO_ENTRIES), 'GET /events/e1/rounds': ok([ROUND]) })
  await open('/events/e1/setup/check')
  await screen.findByText('Add your entries first.')

  expect(screen.queryByText(/asks for/)).toBeNull()
})

test('the lock stays off while a round is larger than the list, and says why', async () => {
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/entries': ok(ENTRIES),
    'GET /events/e1/rounds': ok([ROUND]),
  })
  await open('/events/e1/setup/lock')
  await screen.findByText('Round 1 · Raffle prizes asks for 10 winners, but the list has 3 entries.', { exact: false })

  fireEvent.click(screen.getByLabelText('I’ve checked the list. Lock it in.'))

  expect(screen.getByRole('button', { name: 'Lock in the list' })).toHaveProperty('disabled', true)
  expect(screen.getByText('Lock opens once every round fits the list.')).toBeDefined()
  expect(screen.getByRole('link', { name: 'Edit rounds' }).getAttribute('href')).toBe('/events/e1/setup/rounds')
  expect(calls.some((c) => c.path === '/events/e1/entries/freeze')).toBe(false)
})

test('back from Polar, the step waits for the payment to land, then carries on', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  let gets = 0
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': () => ok(++gets <= 2 ? EVENT : PASS), // the webhook lands on the third look
    'GET /events/e1/entries': ok(listOf(1500)),
  })
  const router = await open('/events/e1/setup/check?checkout=done')
  expect(await screen.findByText('Payment received, updating your event…')).toBeDefined()
  // The limit stays in view while the pass is on its way, with nothing to buy twice.
  const pending = await screen.findByRole('region', { name: /This list has 1,500 entries/ })
  expect(pending.textContent).toContain('Your Event Pass is on its way')
  expect(within(pending).queryByRole('button', { name: /Buy Event Pass/ })).toBeNull()
  await waitFor(() => expect(router.state.location.search).toBe('')) // cleared by an effect

  for (const _ of [1, 2]) await act(async () => vi.advanceTimersByTimeAsync(POLL_MS))
  expect(await screen.findByText(/^Event Pass added to Spring Fair/)).toBeDefined()
  expect(screen.getByText('Event Pass plan: up to 3,000')).toBeDefined()
  expect(screen.queryByRole('region', { name: /This list has/ })).toBeNull()
  expect(screen.getByRole('button', { name: 'Continue' })).toHaveProperty('disabled', false)
})

test('a reload while the payment is on its way keeps waiting, with no second Buy', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  sessionStorage.setItem('glassbowl:checkout:e1', '1')
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok(EVENT), 'GET /events/e1/entries': ok(listOf(1500)) })
  await open('/events/e1/setup/check')

  expect(await screen.findByText('Payment received, updating your event…')).toBeDefined()
  await screen.findByText('Over the Free limit of 1,000')
  expect(screen.queryByRole('button', { name: /Buy Event Pass/ })).toBeNull()
  expect(screen.getByText('Your payment is on its way to us.')).toBeDefined()
})

test('a tab that never saw Polar waits too once the server hears the payment went through', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, pass_checkout: { status: 'paid' } }),
    'GET /events/e1/entries': ok(listOf(1500)),
  })
  await open('/events/e1/setup/check')

  expect(await screen.findByText('Payment received, updating your event…')).toBeDefined()
  await screen.findByText('Over the Free limit of 1,000')
  expect(screen.queryByRole('button', { name: /Buy Event Pass/ })).toBeNull()
})

test('an open checkout on the server still offers Buy', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, pass_checkout: { status: 'open' } }),
    'GET /events/e1/entries': ok(listOf(1500)),
  })
  await open('/events/e1/setup/check')

  expect(await screen.findByRole('button', { name: 'Buy Event Pass · $9' })).toBeDefined()
  expect(screen.queryByText('Payment received, updating your event…')).toBeNull()
})

test('moving to another step keeps the wait where it was, without polling afresh', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  sessionStorage.setItem('glassbowl:checkout:e1', '1')
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/entries': ok(listOf(1500)),
    'GET /events/e1/rounds': ok([ROUND]),
  })
  const router = await open('/events/e1/setup/check')
  await screen.findByText('Payment received, updating your event…')
  for (let n = 0; n < 30; n++) await act(async () => vi.advanceTimersByTimeAsync(POLL_MS))
  const slow = (await screen.findByText(/taking longer than usual/)).closest('[role="status"]') as HTMLElement
  expect(slow.classList).toContain('callout--warning') // a warning: nothing failed
  expect(slow.closest('.alert')).toBeNull()
  const reads = () => calls.filter((c) => c.method === 'GET' && c.path === '/events/e1').length
  const readsWhenSlow = reads()

  await act(async () => router.navigate('/events/e1/setup/rounds'))
  await heading('Set up the rounds')
  await act(async () => vi.advanceTimersByTimeAsync(POLL_MS * 3))

  expect(screen.getByText(/taking longer than usual/)).toBeDefined()
  expect(reads()).toBe(readsWhenSlow)
})

test('the pass arriving shows on the step it lands on, until the organiser moves on', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(PASS),
    'GET /events/e1/entries': ok(listOf(1500)),
    'GET /events/e1/rounds': ok([ROUND]),
  })
  const router = await open('/events/e1/setup/check?checkout=done')
  expect(await screen.findByText(/^Event Pass added to Spring Fair/)).toBeDefined()

  await act(async () => router.navigate('/events/e1/setup/rounds'))
  await heading('Set up the rounds')
  expect(screen.queryByText(/^Event Pass added to Spring Fair/)).toBeNull()

  await act(async () => router.navigate('/events/e1/setup/check'))
  await heading('Check the IDs')
  expect(screen.queryByText(/^Event Pass added to Spring Fair/)).toBeNull()
})

test('the pass arriving can be closed', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok(PASS), 'GET /events/e1/entries': ok(listOf(1500)) })
  await open('/events/e1/setup/check?checkout=done')
  await screen.findByText(/^Event Pass added to Spring Fair/)

  await press('Dismiss')

  expect(screen.queryByText(/^Event Pass added to Spring Fair/)).toBeNull()
})

test('a payment on its way shows on every step, for operators too', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const pending = { ...EVENT, role: 'operator', entry_count: 1240, pass_checkout: { status: 'paid' } }
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok(pending), 'GET /events/e1/entries': ok(listOf(1240)) })
  const router = await open('/events/e1/setup/details')
  await heading('The event')
  expect(screen.getByText('Payment received, updating your event…')).toBeDefined()

  await act(async () => router.navigate('/events/e1/setup/entries'))
  await heading('Add your entries')

  expect(screen.getByText('Payment received, updating your event…')).toBeDefined()
  expect(
    await screen.findByText(
      'That’s 240 over Free’s limit of 1,000 entries. Your Event Pass is on its way, so you can continue.',
    ),
  ).toBeDefined()
})

test('a payment the server knows of beats Polar’s back link in another tab', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, pass_checkout: { status: 'paid' } }),
    'GET /events/e1/entries': ok(listOf(1500)),
  })
  await open('/events/e1/setup/check?checkout=cancelled')

  expect(await screen.findByText('Payment received, updating your event…')).toBeDefined()
  expect(screen.queryByText(/Nothing was charged/)).toBeNull()
  expect(screen.queryByRole('button', { name: /Buy Event Pass/ })).toBeNull()
})

test('the pass arriving says what it added, and shows the owner where to use it', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok(PASS), 'GET /events/e1/entries': ok(listOf(1500)) })
  await open('/events/e1/setup/check?checkout=done')

  const note = (await screen.findByText(/^Event Pass added to Spring Fair/)).closest('[role="status"]') as HTMLElement
  expect(note.textContent).toContain(
    'Event Pass added to Spring Fair: up to 3,000 entries, unlimited rounds, up to 3 operators, your logo on the projector.',
  )
  expect(within(note).getByRole('link', { name: 'Invite operators' }).getAttribute('href')).toBe('/events/e1?tab=people')
  expect(within(note).getByRole('link', { name: 'Add your logo' }).getAttribute('href')).toBe(
    '/events/e1/setup/details',
  )
})

test('an operator sees the pass arrive, without the owner’s links', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  let gets = 0
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': () =>
      ok(++gets === 1 ? { ...EVENT, role: 'operator', pass_checkout: { status: 'paid' } } : { ...PASS, role: 'operator' }),
    'GET /events/e1/entries': ok(listOf(1500)),
  })
  await open('/events/e1/setup/check')
  expect(await screen.findByText('Payment received, updating your event…')).toBeDefined()

  await act(async () => vi.advanceTimersByTimeAsync(POLL_MS))

  const note = (await screen.findByText(/^Event Pass added to Spring Fair/)).closest('[role="status"]') as HTMLElement
  expect(within(note).queryByRole('link')).toBeNull()
})

test('Buy steps back beside Continue where the step can go on without the pass', async () => {
  const three = [1, 2, 3].map((number) => ({ ...ROUND, number }))
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok(EVENT), 'GET /events/e1/rounds': ok(three) })
  await open('/events/e1/setup/rounds')

  const callout = await screen.findByRole('region', { name: 'Free covers up to 3 rounds.' })
  expect(within(callout).getByRole('button', { name: 'Buy Event Pass · $9' }).className).toContain('button--secondary')
  expect(callout.textContent).toContain('Secure checkout by Polar, our reseller. You’ll come back here.')
})

test('while a payment is on its way, the rounds step keeps the Free limit and no Add a round', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  sessionStorage.setItem('glassbowl:checkout:e1', '1')
  const three = [1, 2, 3].map((number) => ({ ...ROUND, number }))
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok(EVENT), 'GET /events/e1/rounds': ok(three) })
  await open('/events/e1/setup/rounds')

  expect(await screen.findByText('Payment received, updating your event…')).toBeDefined()
  const pending = await screen.findByRole('region', { name: 'Free covers up to 3 rounds.' })
  expect(pending.textContent).toContain('Your Event Pass is on its way')
  expect(screen.queryByRole('button', { name: /Buy Event Pass/ })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Add a round' })).toBeNull()
})

test('back from Polar without paying says nothing was charged', async () => {
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok(EVENT), 'GET /events/e1/entries': ok(listOf(1500)) })
  await open('/events/e1/setup/check?checkout=cancelled')
  expect(await screen.findByText('Payment cancelled. Nothing was charged.')).toBeDefined()
  expect(await screen.findByRole('button', { name: 'Buy Event Pass · $9' })).toBeDefined()
})

test('the lock step shows the event’s plan', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(PASS),
    'GET /events/e1/entries': ok(ENTRIES),
    'GET /events/e1/rounds': ok([ROUND]),
  })
  await open('/events/e1/setup/lock')
  expect(await screen.findByText('Event Pass · up to 3,000 entries')).toBeDefined()
})

test('the rounds step offers the Event Pass at the Free plan’s third round, and returns there from Polar', async () => {
  const assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, assign })
  const three = [1, 2, 3].map((number) => ({ ...ROUND, number }))
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/entries': ok(ENTRIES),
    'GET /events/e1/rounds': ok(three),
    'POST /events/e1/checkout': ok({ url: 'https://sandbox.polar.sh/checkout/polar_c_test_1' }),
  })
  await open('/events/e1/setup/rounds')
  const callout = await screen.findByRole('region', { name: 'Free covers up to 3 rounds.' })
  expect(screen.queryByRole('button', { name: 'Add a round' })).toBeNull()
  expect(within(callout).getByRole('link', { name: 'Compare plans' }).getAttribute('href')).toBe('/pricing')
  await act(async () => fireEvent.click(within(callout).getByRole('button', { name: 'Buy Event Pass · $9' })))
  expect(calls.find((c) => c.path === '/events/e1/checkout')?.body).toEqual({ step: 'rounds' })
  expect(assign).toHaveBeenCalledWith('https://sandbox.polar.sh/checkout/polar_c_test_1')
  vi.unstubAllGlobals()
})

test('the Event Pass offer at the rounds limit calls the people who help run the draw operators', async () => {
  const three = [1, 2, 3].map((number) => ({ ...ROUND, number }))
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok(EVENT), 'GET /events/e1/entries': ok(ENTRIES), 'GET /events/e1/rounds': ok(three) })
  await open('/events/e1/setup/rounds')
  const callout = await screen.findByRole('region', { name: 'Free covers up to 3 rounds.' })
  expect(callout.textContent).toContain('operators to run the draw')
  expect(callout.textContent).not.toMatch(/helpers/)
})

const LIVE = { cap: 2, others: [], would_be_live_until: '2027-04-12T16:00:00Z' }
const AUTUMN = { name: 'Autumn Fair', live_until: '2027-04-03T16:00:00Z' }
/** A London event: its end is a midnight there, 7 in the morning in Manila. */
const HARVEST = { name: 'Harvest Supper', live_until: '2027-04-02T23:00:00Z' }
/** Each read of the event in turn, the last one again after that: setup's, the lock step's, then any later. */
const inTurn = (...states: unknown[]) => {
  let reads = 0
  return () => ok({ ...EVENT, live_events: states[Math.min(reads++, states.length - 1)] })
}
const WINTER = { name: 'Winter Fete', live_until: '2027-04-04T16:00:00Z' }

test('going back to an earlier step keeps the later steps done, and they still link', async () => {
  await openLock(null)
  await heading('Lock in the list')
  const stepper = () => within(screen.getByRole('navigation', { name: 'Setup steps' }))
  fireEvent.click(stepper().getByRole('link', { name: /^Event\s?\(done\)$/ }))
  await heading('Name your event')
  // The list is in, so every step before the lock is done; the lock isn't.
  for (const [name, path] of [
    ['Rounds', 'rounds'],
    ['Entries', 'entries'],
    ['Columns', 'columns'],
    ['Check IDs', 'check'],
  ]) {
    expect(stepper().getByRole('link', { name: new RegExp(`^${name}\\s?\\(done\\)$`) }).getAttribute('href')).toBe(
      `/events/e1/setup/${path}`,
    )
  }
  expect(stepper().queryByRole('link', { name: /Lock in/ })).toBeNull()
  expect(stepper().queryByRole('link', { name: /^Event/ })).toBeNull()
})

test('an event with rounds but no list yet has its rounds done from the start', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, round_count: 1 }),
    'GET /events/e1/rounds': ok([ROUND]),
    'GET /events/e1/entries': ok({ total: 0, frozen: false, entries: [] }),
  })
  await open('/events/e1/setup/details')
  await heading('Name your event')
  const stepper = within(screen.getByRole('navigation', { name: 'Setup steps' }))
  expect(stepper.getByRole('link', { name: /^Rounds\s?\(done\)$/ })).toBeDefined()
  expect(stepper.queryByRole('link', { name: /^Entries/ })).toBeNull()
})

async function openLock(liveEvents: unknown, more: Replies = {}) {
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, live_events: liveEvents }),
    'GET /events/e1/entries': ok(ENTRIES),
    'GET /events/e1/entries?offset=2&limit=1': ok({ ...ENTRIES, entries: [ENTRIES.entries[2]] }),
    'GET /events/e1/rounds': ok([LOCKABLE]),
    ...more,
  })
  await open('/events/e1/setup/lock')
  return calls
}

test('on Free with slots left, the lock step says what locking uses and until when, in the event’s time zone', async () => {
  await openLock(LIVE)
  expect(await screen.findByText('This will use 1 of your 2 live events on Free.')).toBeDefined()
  expect(
    screen.getByText(
      'It holds the slot from when you lock it until the end of Mon 12 Apr. Then the slot is free again.',
    ),
  ).toBeDefined()
  expect(screen.getByText('You’ll have 1 live event left.')).toBeDefined()
  await screen.findByText('3 · IDs GB-0001 to GB-0003 · no duplicates')
  fireEvent.click(screen.getByLabelText('I’ve checked the list. Lock it in.'))
  expect(screen.getByRole('button', { name: 'Lock in the list' })).toHaveProperty('disabled', false)
})

test('for an event whose date has passed, the lock step says why it stays live past it', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, date: '2020-01-01', live_events: LIVE }),
    'GET /events/e1/entries': ok(ENTRIES),
    'GET /events/e1/entries?offset=2&limit=1': ok({ ...ENTRIES, entries: [ENTRIES.entries[2]] }),
    'GET /events/e1/rounds': ok([ROUND]),
  })
  await open('/events/e1/setup/lock')
  expect(await screen.findByText('Spring Fair · Wed 1 Jan 2020 (passed)')).toBeDefined()
  expect(
    screen.getByText(
      'It holds the slot from when you lock it until the end of Mon 12 Apr, the day after you lock it: a locked event holds its slot at least that long. Then the slot is free again.',
    ),
  ).toBeDefined()
})

test('on Free with the last slot, the lock step warns and names the other live event', async () => {
  await openLock({ ...LIVE, others: [AUTUMN] })
  expect(await screen.findByText('This will use your last live event on Free.')).toBeDefined()
  expect(
    screen.getByText(
      'Autumn Fair holds a live slot until the end of Sat 3 Apr. This one would hold the last slot until the end of Mon 12 Apr.',
    ),
  ).toBeDefined()
  expect(
    screen.getByText('Until a slot frees up, you can’t lock another free event. An Event Pass doesn’t use a slot.'),
  ).toBeDefined()
  await screen.findByText('3 · IDs GB-0001 to GB-0003 · no duplicates')
  fireEvent.click(screen.getByLabelText('I’ve checked the list. Lock it in.'))
  expect(screen.getByRole('button', { name: 'Lock in the list' })).toHaveProperty('disabled', false)
})

test('on Free with no slot left, the lock is disabled up front and the Event Pass offered', async () => {
  const assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, assign })
  const calls = await openLock(
    { ...LIVE, others: [AUTUMN, WINTER] },
    { 'POST /events/e1/checkout': ok({ url: 'https://sandbox.polar.sh/checkout/polar_c_test_3' }) },
  )
  const callout = await screen.findByRole('region', { name: 'Both of your live events on Free are taken.' })
  expect(
    within(callout).getByText(
      'The next slot frees up at the end of Sat 3 Apr, when Autumn Fair releases it. Lock this list then, or get an Event Pass to lock it now: $9, paid once, and it doesn’t use a slot.',
    ),
  ).toBeDefined()
  expect(within(callout).queryByRole('link')).toBeNull()
  await screen.findByText('3 · IDs GB-0001 to GB-0003 · no duplicates')
  // The box is off with the lock: there's nothing to tick that couldn't be locked.
  expect(screen.getByLabelText('I’ve checked the list. Lock it in.')).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: 'Lock in the list' })).toHaveProperty('disabled', true)
  expect(screen.getByText('Lock opens when a slot frees up, or with an Event Pass.')).toBeDefined()
  expect(screen.queryByText(/This will use/)).toBeNull()
  await act(async () => fireEvent.click(within(callout).getByRole('button', { name: 'Buy Event Pass · $9' })))
  expect(calls.find((c) => c.path === '/events/e1/checkout')?.body).toEqual({ step: 'lock' })
  expect(assign).toHaveBeenCalledWith('https://sandbox.polar.sh/checkout/polar_c_test_3')
  expect(calls.some((c) => c.path === '/events/e1/entries/freeze')).toBe(false)
  vi.unstubAllGlobals()
})

test('with a round too large and no slot left, the lock names the round first and offers no Event Pass', async () => {
  const calls = await openLock({ ...LIVE, others: [AUTUMN, WINTER] }, { 'GET /events/e1/rounds': ok([ROUND]) })
  await screen.findByText('Round 1 · Raffle prizes asks for 10 winners, but the list has 3 entries.', { exact: false })

  fireEvent.click(screen.getByLabelText('I’ve checked the list. Lock it in.'))

  expect(screen.getByRole('button', { name: 'Lock in the list' })).toHaveProperty('disabled', true)
  expect(
    screen.getByText('Lock opens once every round fits the list, then when a slot frees up or with an Event Pass.'),
  ).toBeDefined()
  expect(screen.queryByRole('button', { name: /Buy Event Pass/ })).toBeNull()
  expect(screen.queryByRole('region', { name: 'Both of your live events on Free are taken.' })).toBeNull()
  expect(screen.queryByText(/This will use/)).toBeNull()
  expect(calls.some((c) => c.path === '/events/e1/checkout')).toBe(false)
})

test('a paid event’s lock step says nothing about live events', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...PASS, live_events: null }),
    'GET /events/e1/entries': ok(ENTRIES),
    'GET /events/e1/rounds': ok([ROUND]),
  })
  await open('/events/e1/setup/lock')
  await screen.findByText('Event Pass · up to 3,000 entries')
  expect(screen.queryByText(/live event/)).toBeNull()
})

test('a lock refused by Free’s live events says when a slot frees up, offers the Event Pass, and returns there from Polar', async () => {
  const assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, assign })
  // Locked meanwhile in another tab: the step thought a slot was left.
  const calls = await openLock(
    { ...LIVE, others: [AUTUMN] },
    {
      'GET /events/e1': inTurn({ ...LIVE, others: [AUTUMN] }, { ...LIVE, others: [AUTUMN] }, { ...LIVE, others: [AUTUMN, WINTER] }),
      'POST /events/e1/entries/freeze': {
        status: 402,
        body: {
          error: {
            code: 'plan_limit_exceeded',
            message: 'Free allows 2 live events at a time',
            details: {
              limit: 'free_events',
              plan: 'FREE',
              lift: 'event_pass',
              allowed: 2,
              requested: 3,
              live: [AUTUMN, WINTER],
            },
          },
        },
      },
      'POST /events/e1/checkout': ok({ url: 'https://sandbox.polar.sh/checkout/polar_c_test_2' }),
    },
  )
  await screen.findByText('3 · IDs GB-0001 to GB-0003 · no duplicates')
  fireEvent.click(screen.getByLabelText('I’ve checked the list. Lock it in.'))
  await press('Lock in the list')
  const callout = await screen.findByRole('region', { name: 'Both of your live events on Free are taken.' })
  expect(within(callout).getByText(/The next slot frees up at the end of Sat 3 Apr, when Autumn Fair releases it\./)).toBeDefined()
  expect(screen.queryByText('This will use your last live event on Free.')).toBeNull()
  expect(screen.getByRole('button', { name: 'Lock in the list' })).toHaveProperty('disabled', true)
  await act(async () => fireEvent.click(within(callout).getByRole('button', { name: 'Buy Event Pass · $9' })))
  expect(calls.find((c) => c.path === '/events/e1/checkout')?.body).toEqual({ step: 'lock' })
  expect(assign).toHaveBeenCalledWith('https://sandbox.polar.sh/checkout/polar_c_test_2')
  vi.unstubAllGlobals()
})

test('other events’ ends show as the moment they come in this event’s time zone', async () => {
  await openLock({ ...LIVE, others: [HARVEST] })
  expect(
    await screen.findByText(
      'Harvest Supper holds a live slot until 7:00 AM on Sat 3 Apr. This one would hold the last slot until the end of Mon 12 Apr.',
    ),
  ).toBeDefined()
  cleanup()
  await openLock({ ...LIVE, others: [HARVEST, AUTUMN] })
  const callout = await screen.findByRole('region', { name: 'Both of your live events on Free are taken.' })
  expect(within(callout).getByText(/The next slot frees up at 7:00 AM on Sat 3 Apr, when Harvest Supper releases it\./)).toBeDefined()
})

test('the lock step reads Free’s live events again, so a slot freed since setup opened unlocks it', async () => {
  const calls = await openLock(null, { 'GET /events/e1': inTurn({ ...LIVE, others: [AUTUMN, WINTER] }, { ...LIVE, others: [WINTER] }) })
  expect(await screen.findByText('This will use your last live event on Free.')).toBeDefined()
  expect(screen.queryByRole('region', { name: 'Both of your live events on Free are taken.' })).toBeNull()
  expect(calls.filter((c) => c.path === '/events/e1').length).toBe(2)
  await screen.findByText('3 · IDs GB-0001 to GB-0003 · no duplicates')
  fireEvent.click(screen.getByLabelText('I’ve checked the list. Lock it in.'))
  expect(screen.getByRole('button', { name: 'Lock in the list' })).toHaveProperty('disabled', false)
})

test('a live events refusal gives way when a fresh read shows a slot free', async () => {
  const last = { ...LIVE, others: [AUTUMN] }
  await openLock(null, {
    'GET /events/e1': inTurn(last, last, last), // the other tab's event ended meanwhile
    'POST /events/e1/entries/freeze': {
      status: 402,
      body: {
        error: {
          code: 'plan_limit_exceeded',
          message: 'Free allows 2 live events at a time',
          details: { limit: 'free_events', plan: 'FREE', lift: 'event_pass', allowed: 2, live: [AUTUMN, WINTER] },
        },
      },
    },
  })
  await screen.findByText('3 · IDs GB-0001 to GB-0003 · no duplicates')
  await screen.findByText('This will use your last live event on Free.')
  fireEvent.click(screen.getByLabelText('I’ve checked the list. Lock it in.'))
  await press('Lock in the list')
  await waitFor(() =>
    expect(screen.queryByRole('region', { name: 'Both of your live events on Free are taken.' })).toBeNull(),
  )
  expect(screen.getByText('This will use your last live event on Free.')).toBeDefined()
  expect(screen.getByRole('button', { name: 'Lock in the list' })).toHaveProperty('disabled', false)
})

test('a paid event adds rounds past three', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(PASS),
    'GET /events/e1/entries': ok(ENTRIES),
    'GET /events/e1/rounds': ok([1, 2, 3].map((number) => ({ ...ROUND, number }))),
  })
  await open('/events/e1/setup/rounds')
  expect(await screen.findByRole('button', { name: 'Add a round' })).toBeDefined()
  expect(screen.queryByRole('region', { name: /covers up to/ })).toBeNull()
})

test('on Free, the details step says the projector shows the badge and offers the pass', async () => {
  fakeApi({ ...SIGNED_IN, 'GET /events/e1': ok({ ...EVENT, logo: null }), 'GET /events/e1/entries': ok(NO_ENTRIES) })
  await open('/events/e1/setup/details')
  await heading('Name your event')
  const callout = await screen.findByRole('region', { name: 'On Free, the projector shows “Powered by Glassbowl”.' })
  expect(within(callout).getByRole('button', { name: 'Buy Event Pass · $9' })).toBeDefined()
})

test('a paid event uploads, shows and removes its logo', async () => {
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...PASS, logo: null }),
    'GET /events/e1/entries': ok(NO_ENTRIES),
    'PUT /events/e1/logo': ok({ url: '/public/events/e1/logo/ab12' }),
    'DELETE /events/e1/logo': { status: 204 },
  })
  await open('/events/e1/setup/details')
  await heading('Name your event')
  const file = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'logo.svg', { type: 'image/svg+xml' })
  const input = document.querySelector('.logo-section input[type="file"]') as HTMLInputElement
  await act(async () => fireEvent.change(input, { target: { files: [file] } }))
  const preview = await screen.findByRole('img', { name: 'Your logo, as the projector shows it' })
  expect(preview.getAttribute('src')).toBe(`${API_URL}/public/events/e1/logo/ab12`)
  expect(calls.some((c) => c.method === 'PUT' && c.path === '/events/e1/logo')).toBe(true)

  await press('Remove')
  expect(screen.queryByRole('img', { name: 'Your logo, as the projector shows it' })).toBeNull()
  expect(calls.some((c) => c.method === 'DELETE')).toBe(true)
})

test('the date is read back in words, in the event’s time zone, as it’s picked', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-12-23T08:00:00Z') })
  fakeApi({ ...SIGNED_IN })
  await open('/events/new')
  await heading('Name your event')
  expect(screen.queryByText(/Saturday/)).toBeNull()
  type('Date', '2027-01-09')
  type('Time zone', 'Europe/London')
  const readBack = screen.getByText('Saturday 9 January 2027 · Europe/London')
  expect(screen.getByLabelText('Date').getAttribute('aria-describedby')).toContain(readBack.id)
  type('Time zone', 'America/New_York')
  expect(screen.getByText('Saturday 9 January 2027 · America/New York')).toBeDefined()
})

const yourBowl = () => within(screen.getByRole('complementary', { name: 'Your bowl' }))

test('“Your bowl” starts empty on Free, then counts the list against the plan', async () => {
  fakeApi({ ...SIGNED_IN })
  await open('/events/new')
  await heading('Name your event')
  expect(yourBowl().getByText('Empty for now. Your entries go in at step 3.')).toBeDefined()
  expect(yourBowl().getByText('0 of 1,000')).toBeDefined()
  expect(yourBowl().getByText('Free')).toBeDefined()
  cleanup()

  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, entry_count: 3 }),
    'GET /events/e1/entries': ok(ENTRIES),
    'GET /events/e1/entries?offset=2&limit=1': ok({ ...ENTRIES, entries: [ENTRIES.entries[2]] }),
  })
  await open('/events/e1/setup/check')
  await heading('Check the IDs')
  expect(await yourBowl().findByText('IDs GB-0001 to GB-0003')).toBeDefined()
  expect(yourBowl().getByText('3 of 1,000')).toBeDefined()
  expect(yourBowl().getByText('entries')).toBeDefined()
})

test('“Your bowl” counts a file read but not imported yet, and says how far over the plan it is', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/entries': ok(NO_ENTRIES),
    'POST /events/e1/entries/inspect': ok({
      format: 'csv',
      rows: 1240,
      headers: ['Name'],
      preview: [['Ana']],
      sheets: [],
      sheet: null,
    }),
  })
  await open('/events/e1/setup/entries')
  await heading('Add your entries')
  const file = new File(['Name\n'], 'all-tickets.csv', { type: 'text/csv' })
  await act(async () => fireEvent.change(screen.getByLabelText('Choose a file'), { target: { files: [file] } }))
  await heading('Choose what people see')
  expect(yourBowl().getByText('1,240')).toBeDefined()
  expect(yourBowl().getByText('Read from all-tickets.csv, not imported yet')).toBeDefined()
  expect(yourBowl().getByText('240 over')).toBeDefined()
  // And said in the step itself, next to the file, with the way past it.
  expect(
    screen.getByText(
      'This file has 1,240 rows, more than the 1,000 entries Free covers. Use a smaller file, or import this one and buy an Event Pass on the next step.',
    ),
  ).toBeDefined()
})

test('a list already loaded over the free plan is flagged at the entries step too', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, entry_count: 1240 }),
    'GET /events/e1/entries': ok(listOf(1240)),
  })
  await open('/events/e1/setup/entries')
  await heading('Add your entries')
  expect(
    await screen.findByText(
      'That’s 240 over Free’s limit of 1,000 entries. Use a smaller file, or continue and buy an Event Pass at Check IDs.',
    ),
  ).toBeDefined()
  cleanup()

  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, entry_count: 3500 }),
    'GET /events/e1/entries': ok(listOf(3500)),
  })
  await open('/events/e1/setup/entries')
  await heading('Add your entries')
  expect(
    await screen.findByText(
      'That’s 2,500 over Free’s limit of 1,000 entries. The Event Pass, up to 3,000 entries, is the largest plan for now: you can continue, but you’ll need a smaller list to get past Check IDs.',
    ),
  ).toBeDefined()
})

test('the list summary is read once for the steps, not again on each step', async () => {
  const calls = await openLock(null)
  await screen.findByText('3 · IDs GB-0001 to GB-0003 · no duplicates')
  fireEvent.click(screen.getByRole('link', { name: 'Back' }))
  await heading('Check the IDs')
  expect(await yourBowl().findByText('IDs GB-0001 to GB-0003')).toBeDefined()
  const summaryReads = calls.filter((c) => /\/entries\?.*limit=1(&|$)/.test(c.path))
  expect(summaryReads.length).toBe(2) // the first and the last entry, once
})

test('a list summary that failed to load is read again on the next step', async () => {
  let failures = 1
  await openLock(null, {
    'GET /events/e1/entries': () =>
      failures-- > 0 ? { status: 500, body: { error: { code: 'internal_error', message: 'down', details: {} } } } : ok(ENTRIES),
  })
  expect(await screen.findByText('The list didn’t load. Reload the page to try again.')).toBeDefined()
  fireEvent.click(screen.getByRole('link', { name: 'Back' }))
  await heading('Check the IDs')
  expect(await yourBowl().findByText('IDs GB-0001 to GB-0003')).toBeDefined()
  expect(screen.queryByText('The list didn’t load. Reload the page to try again.')).toBeNull()
})
