import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { routerAt } from '../test/router'
import { fakeApi, ok, type Replies, type Reply } from '../test/fakeApi'

const SIGNED_IN = { 'GET /health': ok({ status: 'ok' }), 'GET /me': ok({ id: 'a1', email: 'jo@example.com' }) }
const LIMITS = { entries: 1000, rounds: 3, operators: false, max_operators: 0, logo: false }
const event = (id: string, name: string, fields: object) => ({
  id,
  name,
  role: 'owner',
  date: null,
  time_zone: null,
  organiser: null,
  frozen_at: null,
  pool_root: null,
  plan: 'FREE',
  limits: LIMITS,
  retention_days: 30,
  private_deleted_at: null,
  private_deletion_due: null,
  logo: null,
  entry_count: 0,
  round_count: 0,
  finished: false,
  live_events: null,
  pass_checkout: null,
  ...fields,
})
const EVENTS = [
  event('e1', 'Spring Fair', { frozen_at: '2027-03-06T04:40:00Z', entry_count: 409, round_count: 3 }),
  event('e2', 'Autumn Fair', { entry_count: 12, round_count: 1 }),
  event('e3', 'Christmas Raffle', { frozen_at: '2026-12-19T04:00:00Z', entry_count: 212, round_count: 3, finished: true }),
]

async function openEvents(events: Reply | (() => Reply), more: Replies = {}) {
  const calls = fakeApi({ ...SIGNED_IN, 'GET /events': events, ...more })
  render(<RouterProvider router={await routerAt('/events')} />)
  return calls
}

beforeEach(() => {
  vi.unstubAllGlobals()
})

afterEach(() => {
  cleanup()
})

test('every ticket has its status and one next step in the same place, after the title', async () => {
  await openEvents(ok(EVENTS))
  const list = await screen.findByRole('list', { name: 'Your events' })
  const tickets = within(list).getAllByRole('listitem')
  expect(tickets).toHaveLength(3)
  const steps = tickets.map((ticket) => {
    const side = ticket.querySelector('.event-ticket__side')
    expect(side).not.toBeNull()
    // The side is the body's last part, so the step sits in the same column on every ticket.
    expect(side?.parentElement?.lastElementChild).toBe(side)
    const links = within(side as HTMLElement).getAllByRole('link')
    expect(links).toHaveLength(1)
    return [links[0].textContent, links[0].getAttribute('href')]
  })
  expect(steps).toEqual([
    ['Open console', '/events/e1/console'],
    ['Continue setup', '/events/e2'],
    ['View public record', '/v/e3'],
  ])
  // Each title opens the event's page.
  expect(tickets.map((ticket) => within(ticket).getByRole('heading', { level: 2 }).querySelector('a')?.getAttribute('href'))).toEqual([
    '/events/e1',
    '/events/e2',
    '/events/e3',
  ])
  expect(tickets[0].textContent).toContain('409 entries of 1,000')
})

test('each ticket’s step keeps its words as its name and is described by the ticket’s title', async () => {
  await openEvents(ok([...EVENTS, event('e4', 'Harvest Raffle', { frozen_at: '2026-11-01T04:00:00Z', round_count: 1, finished: true })]))
  await screen.findByRole('list', { name: 'Your events' })
  // What a screen reader reads after the link's name: the text of the elements aria-describedby names.
  const description = (link: HTMLElement) =>
    (link.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent)
      .join(' ')
  const records = screen.getAllByRole('link', { name: 'View public record' })
  expect(records).toHaveLength(2)
  expect(description(records[0])).toBe('Christmas Raffle')
  expect(description(records[1])).toBe('Harvest Raffle')
  expect(description(screen.getByRole('link', { name: 'Open console' }))).toBe('Spring Fair')
  expect(description(screen.getByRole('link', { name: 'Continue setup' }))).toBe('Autumn Fair')
})

test('with no events, the empty state shows the still bowl and the one New event', async () => {
  await openEvents(ok([]))
  const empty = await screen.findByRole('region', { name: 'No events yet' })
  expect(empty.querySelector('.bowl--mark')).not.toBeNull()
  expect(within(empty).getByRole('link', { name: 'New event' }).getAttribute('href')).toBe('/events/new')
  expect(screen.getAllByRole('link', { name: 'New event' })).toHaveLength(1)
})

test('a list that didn’t load offers Retry, which loads it again and moves focus to the first event', async () => {
  let answers = 0
  await openEvents(() => (answers++ === 0 ? { status: 503, body: { error: { code: 'unavailable', message: 'Down' } } } : ok(EVENTS)))
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('Your events didn’t load.')
  await act(async () => fireEvent.click(within(alert).getByRole('button', { name: 'Retry' })))
  await screen.findByRole('list', { name: 'Your events' })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Spring Fair' }))
  expect(answers).toBe(2)
})

test('while loading, placeholder tickets keep the list’s shape', async () => {
  await openEvents(ok(EVENTS))
  // The list never answers, so the page stays loading.
  const answer = globalThis.fetch
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    url.endsWith('/events') ? new Promise<Response>(() => {}) : answer(url, init),
  )
  const loading = await screen.findByRole('list', { name: 'Loading your events' })
  expect(loading.getAttribute('aria-busy')).toBe('true')
  expect(loading.querySelectorAll('.ticket')).toHaveLength(3)
})

const ME = (others: { name: string; live_until: string }[]) =>
  ok({ id: 'a1', email: 'jo@example.com', live_events: { cap: 2, others } })
const meReads = (calls: { path: string }[]) => calls.filter((call) => call.path === '/me').length

test('an owner with a free event not locked yet sees Free’s live events in use, read from GET /me', async () => {
  const calls = await openEvents(ok(EVENTS), { 'GET /me': ME([{ name: 'Youth Club Bingo', live_until: '2027-01-09T16:00:00Z' }]) })
  const note = (await screen.findByText('1 of your 2 live events on Free in use.')).closest('.callout') as HTMLElement
  expect(note.textContent).toMatch(/Youth Club Bingo holds a live slot until .+\./)
  expect(note.textContent).toContain('An Event Pass doesn’t use a slot.')
  expect(note.classList.contains('live-note--warning')).toBe(false)
  // It sits above the list, and the page reads no event for it.
  expect(note.compareDocumentPosition(screen.getByRole('list', { name: 'Your events' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(calls.some((call) => call.path.startsWith('/events/'))).toBe(false)
  expect(meReads(calls)).toBe(2) // signing in, then the slots
})

test('with every live slot in use, the note says no other free event can be locked until one ends', async () => {
  await openEvents(ok(EVENTS), {
    'GET /me': ME([
      { name: 'Youth Club Bingo', live_until: '2027-01-09T16:00:00Z' },
      { name: 'Christmas Raffle', live_until: '2027-01-20T16:00:00Z' },
    ]),
  })
  const note = (await screen.findByText('2 of your 2 live events on Free in use.')).closest('.callout') as HTMLElement
  expect(note.classList.contains('live-note--warning')).toBe(true)
  expect(note.textContent).toContain('Until a slot frees up, you can’t lock another free event.')
  // An event holds its slot to the end of its day even once drawn, when its ticket says Finished: never "live".
  expect(note.textContent).not.toMatch(/ is live/)
})

test('with every live slot in use and no draft, the list still says so before a third event is made', async () => {
  await openEvents(ok([EVENTS[0], EVENTS[2]]), {
    'GET /me': ME([
      { name: 'Spring Fair', live_until: '2027-01-09T16:00:00Z' },
      { name: 'Christmas Raffle', live_until: '2027-01-20T16:00:00Z' },
    ]),
  })
  const note = (await screen.findByText('2 of your 2 live events on Free in use.')).closest('.callout') as HTMLElement
  expect(note.textContent).toContain('Until a slot frees up, you can’t lock another free event.')
})

test('a slot in use with no free draft waiting says nothing', async () => {
  await openEvents(ok([EVENTS[0], EVENTS[2]]), { 'GET /me': ME([{ name: 'Spring Fair', live_until: '2027-01-09T16:00:00Z' }]) })
  await screen.findByRole('list', { name: 'Your events' })
  await act(async () => {})
  expect(screen.queryByText(/live events on Free in use/)).toBeNull()
})

test('if the slots don’t load, the list shows without the note', async () => {
  let reads = 0
  await openEvents(ok(EVENTS), {
    'GET /me': () =>
      reads++ === 0 ? ok({ id: 'a1', email: 'jo@example.com' }) : { status: 503, body: { error: { code: 'unavailable', message: 'Down' } } },
  })
  await screen.findByRole('list', { name: 'Your events' })
  await act(async () => {})
  expect(screen.queryByText(/live events on Free in use/)).toBeNull()
})

test('with no locked free event of your own, no slot is in use: no note and no extra request', async () => {
  const calls = await openEvents(ok([EVENTS[1], { ...EVENTS[2], plan: 'PASS' }, event('e4', 'Rotary Gala', { role: 'operator', frozen_at: '2027-01-01T00:00:00Z' })]), {
    'GET /me': ME([{ name: 'Rotary Gala', live_until: '2027-01-09T16:00:00Z' }]),
  })
  await screen.findByRole('list', { name: 'Your events' })
  await act(async () => {})
  expect(screen.queryByText(/live events on Free in use/)).toBeNull()
  expect(meReads(calls)).toBe(1) // signing in only
})
