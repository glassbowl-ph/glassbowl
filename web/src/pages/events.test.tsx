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

const LIVE = (others: { name: string; live_until: string }[]) => ({
  cap: 2,
  others,
  would_be_live_until: '2027-01-11T16:00:00Z',
})

test('an owner with a free event not locked yet sees Free’s live events in use, read once from that event', async () => {
  const calls = await openEvents(ok(EVENTS), {
    'GET /events/e2': ok({ ...EVENTS[1], live_events: LIVE([{ name: 'Youth Club Bingo', live_until: '2027-01-09T16:00:00Z' }]) }),
  })
  const note = (await screen.findByText('1 of your 2 live events on Free in use.')).closest('.callout') as HTMLElement
  expect(note.textContent).toMatch(/Youth Club Bingo holds a live slot until .+\./)
  expect(note.textContent).toContain('An Event Pass doesn’t use a slot.')
  expect(note.classList.contains('live-note--warning')).toBe(false)
  // It sits above the list, and the page asks for that one event only.
  expect(note.compareDocumentPosition(screen.getByRole('list', { name: 'Your events' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(calls.filter((call) => call.path.startsWith('/events/')).map((call) => call.path)).toEqual(['/events/e2'])
})

test('with every live slot in use, the note says no other free event can be locked until one ends', async () => {
  await openEvents(ok(EVENTS), {
    'GET /events/e2': ok({
      ...EVENTS[1],
      live_events: LIVE([
        { name: 'Youth Club Bingo', live_until: '2027-01-09T16:00:00Z' },
        { name: 'Christmas Raffle', live_until: '2027-01-20T16:00:00Z' },
      ]),
    }),
  })
  const note = (await screen.findByText('2 of your 2 live events on Free in use.')).closest('.callout') as HTMLElement
  expect(note.classList.contains('live-note--warning')).toBe(true)
  expect(note.textContent).toContain('Until a slot frees up, you can’t lock another free event.')
  // An event holds its slot to the end of its day even once drawn, when its ticket says Finished: never "live".
  expect(note.textContent).not.toMatch(/ is live/)
})

test('without a free event of your own still being set up, there is no live events note and no extra request', async () => {
  const calls = await openEvents(
    ok([EVENTS[0], EVENTS[2], event('e4', 'Rotary Gala', { role: 'operator' }), event('e5', 'Paid draft', { plan: 'PASS' })]),
  )
  await screen.findByRole('list', { name: 'Your events' })
  expect(screen.queryByText(/live events on Free in use/)).toBeNull()
  expect(calls.some((call) => call.path.startsWith('/events/'))).toBe(false)
})

test('if that event doesn’t load, the list shows without the note', async () => {
  await openEvents(ok(EVENTS), { 'GET /events/e2': { status: 503, body: { error: { code: 'unavailable', message: 'Down' } } } })
  await screen.findByRole('list', { name: 'Your events' })
  await act(async () => {})
  expect(screen.queryByText(/live events on Free in use/)).toBeNull()
})

test('with no locked free event of your own, no slot is in use: no note and no extra request', async () => {
  const calls = await openEvents(ok([EVENTS[1], { ...EVENTS[2], plan: 'PASS' }]))
  await screen.findByRole('list', { name: 'Your events' })
  expect(screen.queryByText(/live events on Free in use/)).toBeNull()
  expect(calls.some((call) => call.path.startsWith('/events/'))).toBe(false)
})
