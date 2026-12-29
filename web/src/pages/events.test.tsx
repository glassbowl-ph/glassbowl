import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { routes } from '../routes'
import { fakeApi, ok, type Reply } from '../test/fakeApi'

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
  ...fields,
})
const EVENTS = [
  event('e1', 'Spring Fair', { frozen_at: '2027-03-06T04:40:00Z', entry_count: 409, round_count: 3 }),
  event('e2', 'Autumn Fair', { entry_count: 12, round_count: 1 }),
  event('e3', 'Christmas Raffle', { frozen_at: '2026-12-19T04:00:00Z', entry_count: 212, round_count: 3, finished: true }),
]

function openEvents(events: Reply | (() => Reply)) {
  fakeApi({ ...SIGNED_IN, 'GET /events': events })
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/events'] })} />)
}

beforeEach(() => {
  vi.unstubAllGlobals()
})

afterEach(() => {
  cleanup()
})

test('every ticket has its status and one next step in the same place, after the title', async () => {
  openEvents(ok(EVENTS))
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

test('with no events, the empty state shows the still bowl and the one New event', async () => {
  openEvents(ok([]))
  const empty = await screen.findByRole('region', { name: 'No events yet' })
  expect(empty.querySelector('.bowl--mark')).not.toBeNull()
  expect(within(empty).getByRole('link', { name: 'New event' }).getAttribute('href')).toBe('/events/new')
  expect(screen.getAllByRole('link', { name: 'New event' })).toHaveLength(1)
})

test('a list that didn’t load offers Retry, which loads it again and moves focus to the first event', async () => {
  let answers = 0
  openEvents(() => (answers++ === 0 ? { status: 503, body: { error: { code: 'unavailable', message: 'Down' } } } : ok(EVENTS)))
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('Your events didn’t load.')
  await act(async () => fireEvent.click(within(alert).getByRole('button', { name: 'Retry' })))
  await screen.findByRole('list', { name: 'Your events' })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Spring Fair' }))
  expect(answers).toBe(2)
})

test('while loading, placeholder tickets keep the list’s shape', async () => {
  openEvents(ok(EVENTS))
  // The list never answers, so the page stays loading.
  const answer = globalThis.fetch
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    url.endsWith('/events') ? new Promise<Response>(() => {}) : answer(url, init),
  )
  const loading = await screen.findByRole('list', { name: 'Loading your events' })
  expect(loading.getAttribute('aria-busy')).toBe('true')
  expect(loading.querySelectorAll('.ticket')).toHaveLength(3)
})
