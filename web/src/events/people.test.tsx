import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { routerAt } from '../test/router'
import { fakeApi, ok, type Replies } from '../test/fakeApi'

const SIGNED_IN = { 'GET /health': ok({ status: 'ok' }), 'GET /me': ok({ id: 'a1', email: 'jo@example.com' }) }
const EVENT = {
  id: 'e1',
  name: 'Spring Fair',
  role: 'owner',
  date: null,
  time_zone: null,
  organiser: null,
  frozen_at: '2027-04-01T10:00:00Z',
  pool_root: 'ab'.repeat(32),
  plan: 'PASS',
  limits: { entries: 3000, rounds: null, operators: true, max_operators: 3, logo: true },
  retention_days: 30,
  private_deleted_at: null,
  entry_count: 0,
  round_count: 0,
  private_deletion_due: null,
  logo: null,
}
const JO = { account_id: 'a1', email: 'jo@example.com', role: 'owner', signed_in: true, invite_email_failed: false }
const CY = { account_id: 'a2', email: 'cy@example.org', role: 'operator', signed_in: true, invite_email_failed: false }
const INVITED = { ...CY, account_id: 'a3', email: 'mo@example.org', signed_in: false }

async function openEvent(event: object, replies: Replies, path = '/events/e1?tab=people') {
  const calls = fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(event),
    'GET /events/e1/rounds': ok([]),
    'GET /events/e1/entries': ok({ total: 0, frozen: true, entries: [] }),
    ...replies,
  })
  render(<RouterProvider router={await routerAt(path)} />)
  return calls
}

const people = async () => screen.findByRole('list', { name: 'People on this event' })
const press = (name: string, scope: HTMLElement = document.body) =>
  act(async () => fireEvent.click(within(scope).getByRole('button', { name })))

beforeEach(() => {
  vi.unstubAllGlobals()
})

afterEach(() => {
  cleanup()
})

test('the owner removes an operator after confirming who', async () => {
  const calls = await openEvent(EVENT, {
    'GET /events/e1/members': ok([JO, CY]),
    'DELETE /events/e1/operators/a2': { status: 204 },
  })
  const list = await people()
  expect(within(list).getAllByRole('button', { name: /^Remove/ })).toHaveLength(1) // not on the owner

  expect(within(list).getByRole('button', { name: 'Remove cy@example.org' }).className).toContain('button--danger-outline')
  await press('Remove cy@example.org', list)
  const dialog = screen.getByRole('dialog', { name: 'Remove cy@example.org?' })
  // The address wraps after the @ and before each dot, never mid-word.
  expect(dialog.querySelector('.dialog__title')?.innerHTML).toContain('cy@<wbr>example<wbr>.org')
  await press('Remove operator', dialog)

  expect(calls.some((c) => c.method === 'DELETE' && c.path === '/events/e1/operators/a2')).toBe(true)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(within(list).queryByText('cy@example.org')).toBeNull()
})

test('cancelling the dialog removes nobody', async () => {
  const calls = await openEvent(EVENT, { 'GET /events/e1/members': ok([JO, CY]) })
  await press('Remove cy@example.org', await people())
  await press('Cancel', screen.getByRole('dialog'))
  expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  expect(screen.getByText('cy@example.org')).toBeTruthy()
})

test('the owner adds an operator by email', async () => {
  const calls = await openEvent(EVENT, {
    'GET /events/e1/members': ok([JO]),
    'POST /events/e1/operators': ok(CY),
  })
  const list = await people()
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: ' cy@example.org ' } })
  await press('Send invite')
  expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ email: 'cy@example.org' })
  expect(within(list).getByText('cy@example.org')).toBeTruthy()
  expect(screen.getByRole('status').textContent).toContain('Invite sent to cy@example.org')
})

test('an operator removed already, from another tab, leaves the list', async () => {
  await openEvent(EVENT, {
    'GET /events/e1/members': ok([JO, CY]),
    'DELETE /events/e1/operators/a2': { status: 404, body: { error: { code: 'not_found', message: 'gone' } } },
  })
  const list = await people()
  await press('Remove cy@example.org', list)
  await press('Remove operator', screen.getByRole('dialog'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(within(list).queryByText('cy@example.org')).toBeNull()
})

test('an operator sees who is on the event but can change nothing', async () => {
  await openEvent({ ...EVENT, role: 'operator' }, { 'GET /events/e1/members': ok([JO, CY]) })
  const list = await people()
  expect(within(list).getByText('jo@example.com')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull()
  expect(screen.queryByLabelText('Email address')).toBeNull()
  expect(screen.getByText('Only the owner can invite or remove people.')).toBeTruthy()
  expect(screen.getByText('Ask jo@example.com if someone else should help run the draw.')).toBeTruthy()
})

test('the list counts people, marks the owner as you and an invite not yet used', async () => {
  await openEvent(EVENT, { 'GET /events/e1/members': ok([JO, CY, INVITED]) })
  const list = await people()
  expect(screen.getByText('3 people · 1 owner, 2 operators')).toBeTruthy()
  expect(within(list).getByText('Owner (you)')).toBeTruthy()
  expect(within(list).getByText('Invited')).toBeTruthy()
  // One label for an invite not used yet: the badge, with the plain role under the address.
  expect(within(list).queryByText(/hasn’t signed in yet/)).toBeNull()
  expect(within(list).getAllByText('Operator')).toHaveLength(2)
  expect(within(list).getByText('JO')).toBeTruthy()
})

test('with only the owner, it says there are no operators yet, and what operators can do', async () => {
  await openEvent(EVENT, { 'GET /events/e1/members': ok([JO]) })
  await people()
  expect(screen.getByText('1 person')).toBeTruthy()
  expect(screen.getByText('No operators yet')).toBeTruthy()
  expect(screen.getByText(/they can add and edit rounds that haven’t started, upload and lock in the list, draw, redraw/)).toBeTruthy()
})

test('people whose addresses start alike get avatars of different tones', async () => {
  const alike = ['qa-owner', 'qa-operator', 'qa-op2'].map((name, n) => ({
    ...CY,
    account_id: `q${n}`,
    email: `${name}@example.com`,
    role: n === 0 ? 'owner' : 'operator',
  }))
  await openEvent(EVENT, { 'GET /events/e1/members': ok(alike) })
  const list = await people()
  const avatars = within(list).getAllByText('QO')
  expect(new Set(avatars.map((avatar) => avatar.className)).size).toBe(3)
})

test('an invite not used yet can be resent', async () => {
  const calls = await openEvent(EVENT, {
    'GET /events/e1/members': ok([JO, CY, INVITED]),
    'POST /events/e1/operators/a3/invite': ok(INVITED),
  })
  const list = await people()
  expect(within(list).queryByRole('button', { name: 'Resend invite to cy@example.org' })).toBeNull() // signed in
  await press('Resend invite to mo@example.org', list)
  expect(calls.some((c) => c.method === 'POST' && c.path === '/events/e1/operators/a3/invite')).toBe(true)
  expect(screen.getByRole('status').textContent).toContain('Invite sent to mo@example.org')
})

test('an invite for someone already on the event keeps their address as typed', async () => {
  await openEvent(EVENT, {
    'GET /events/e1/members': ok([JO, CY]),
    'POST /events/e1/operators': {
      status: 409,
      body: { error: { code: 'conflict', message: 'cy@example.org is already on this event' } },
    },
  })
  await people()
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'cy@example.org' } })
  await press('Send invite')
  expect(screen.getByText('cy@example.org is already on this event.')).toBeTruthy()
})

test('an address that is not one is refused before anything is sent', async () => {
  const calls = await openEvent(EVENT, { 'GET /events/e1/members': ok([JO]) })
  await people()
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'mo@example' } })
  await press('Send invite')
  expect(screen.getByText('Enter a full address, like name@example.org.')).toBeTruthy()
  expect(calls.some((c) => c.method === 'POST')).toBe(false)
})

test('an invite whose email failed says so and can be sent again', async () => {
  const failed = { ...INVITED, invite_email_failed: true }
  const calls = await openEvent(EVENT, {
    'GET /events/e1/members': ok([JO, failed]),
    'POST /events/e1/operators/a3/invite': ok(INVITED),
  })
  const list = await people()
  expect(within(list).getByText('Email didn’t send')).toBeTruthy()
  expect(within(list).getByText('Operator · added, but we couldn’t email the invite')).toBeTruthy()
  await press('Send again to mo@example.org', list)
  expect(calls.some((c) => c.method === 'POST' && c.path === '/events/e1/operators/a3/invite')).toBe(true)
  expect(within(list).queryByText('Email didn’t send')).toBeNull()
  expect(screen.getByRole('status').textContent).toContain('Invite sent to mo@example.org')
})

test('send again for an operator removed meanwhile drops the row instead of blaming the email', async () => {
  const failed = { ...INVITED, invite_email_failed: true }
  await openEvent(EVENT, {
    'GET /events/e1/members': ok([JO, failed]),
    'POST /events/e1/operators/a3/invite': { status: 404, body: { error: { code: 'not_found', message: 'gone' } } },
  })
  const list = await people()
  await press('Send again to mo@example.org', list)
  expect(within(list).queryByText('mo@example.org')).toBeNull()
})

test('send again that never reaches the server says so and changes nothing', async () => {
  const failed = { ...INVITED, invite_email_failed: true }
  await openEvent(EVENT, {
    'GET /events/e1/members': ok([JO, failed]),
    'POST /events/e1/operators/a3/invite': { status: 500, body: { error: { code: 'internal_error', message: 'oops' } } },
  })
  const list = await people()
  await press('Send again to mo@example.org', list)
  expect(screen.getByRole('status').textContent).toContain('That didn’t go through')
  expect(within(list).getByText('Email didn’t send')).toBeTruthy()
})

test('at the plan’s limit the invite card says so instead of the field', async () => {
  const more = [2, 3, 4].map((n) => ({ ...CY, account_id: `a${n}`, email: `op${n}@example.org` }))
  await openEvent(EVENT, { 'GET /events/e1/members': ok([JO, ...more]) })
  await people()
  expect(screen.getByRole('heading', { name: '3 of 3 operators' })).toBeTruthy()
  expect(screen.queryByLabelText('Email address')).toBeNull()
})

test('a list that did not load says so, and Try again loads it', async () => {
  let fail = true
  await openEvent(EVENT, {
    'GET /events/e1/members': () =>
      fail ? { status: 500, body: { error: { code: 'internal_error', message: 'down' } } } : ok([JO]),
  })
  expect(await screen.findByText('The people on this event didn’t load.')).toBeTruthy()
  expect(screen.queryByLabelText('Email address')).toBeNull() // never invites blind
  fail = false
  await press('Try again')
  expect(await people()).toBeTruthy()
})

test('the event page has tabs, and People only on a plan with operators', async () => {
  await openEvent(EVENT, { 'GET /events/e1/members': ok([JO]) }, '/events/e1')
  const tabs = await screen.findByRole('navigation', { name: 'Event' })
  expect(within(tabs).getAllByRole('link').map((l) => l.textContent)).toEqual(['Overview', 'Entries', 'Rounds', 'People'])
  expect(within(tabs).getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe('page')
  await act(async () => fireEvent.click(within(tabs).getByRole('link', { name: 'Entries' })))
  expect(screen.getByRole('heading', { name: 'Entries' })).toBeTruthy()
  cleanup()

  await openEvent({ ...EVENT, plan: 'FREE', limits: { ...EVENT.limits, operators: false, max_operators: 0 } }, {}, '/events/e1')
  const freeTabs = await screen.findByRole('navigation', { name: 'Event' })
  expect(within(freeTabs).queryByRole('link', { name: 'People' })).toBeNull()
})

test('the owner can open People while still setting the event up', async () => {
  await openEvent({ ...EVENT, frozen_at: null, pool_root: null }, { 'GET /events/e1/members': ok([JO]) })
  expect(await people()).toBeTruthy()
  expect(screen.getByLabelText('Email address')).toBeTruthy()
  // The other tabs would only send them back to setup, so only People is listed.
  const tabs = screen.getByRole('navigation', { name: 'Event' })
  expect(within(tabs).getAllByRole('link').map((l) => l.textContent)).toEqual(['People'])
})

test('the overview shows how far the draw has got and links to the public record', async () => {
  const round = { prize: 'Hamper', winners: 2, batch_size: 2, alternates: 2, prior_winners: 'EXCLUDE', live_view: true, reveal_mode: 'batch' }
  await openEvent(
    { ...EVENT, entry_count: 1500 },
    {
      'GET /events/e1/rounds': ok([
        { ...round, number: 1 },
        { ...round, number: 2 },
      ]),
      'GET /events/e1/rounds/1': ok({ ...round, number: 1, drawn: 2, eligible: 10, batches: [] }),
      'GET /events/e1/rounds/2': ok({ ...round, number: 2, drawn: 0, eligible: 8, batches: [] }),
    },
    '/events/e1',
  )
  const stats = within(await screen.findByRole('region', { name: 'Overview' }))
  await waitFor(() => expect(stats.getByText('of 2', { exact: false }).closest('p')?.textContent).toBe('1 of 2'))
  // The hero's stub and the entries stat both count the list.
  expect(screen.getAllByText('1,500')).toHaveLength(2)
  expect(stats.getByText('2 winners · complete')).toBeTruthy()
  expect(stats.getByText('Batch 1 of 1 · ready')).toBeTruthy()
  expect(stats.getByText('Next in the console:').closest('p')?.textContent).toBe('Next in the console: Round 2 · Hamper, batch 1 of 1.')
  expect(screen.getByRole('link', { name: 'View the public record' }).getAttribute('href')).toBe('/v/e1')
  expect(screen.getByRole('link', { name: 'Open console' })).toBeTruthy()
})

test('the delete-private-data dialog opens on Cancel, so a second Enter deletes nothing', async () => {
  const calls = await openEvent(
    { ...EVENT, entry_count: 2 },
    { 'GET /events/e1/entries': ok({ total: 2, frozen: true, entries: [{ position: 0, id: 'GB-0001', label: 'Ana', row: 2 }] }) },
    '/events/e1?tab=entries',
  )
  const trigger = await screen.findByRole('button', { name: 'Delete private data now' })
  expect(trigger.className).toContain('button--danger-outline')
  await act(async () => fireEvent.click(trigger))
  const dialog = screen.getByRole('dialog', { name: 'Delete the private data now?' })
  expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }))
  await press('Cancel', dialog)
  expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
})

test('the remove-operator dialog opens on Cancel too', async () => {
  await openEvent(EVENT, { 'GET /events/e1/members': ok([JO, CY]) })
  await press('Remove cy@example.org', await people())
  const dialog = screen.getByRole('dialog', { name: 'Remove cy@example.org?' })
  expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }))
})

test('the hero ticket shows the count against the plan, the lock-in and the fingerprint', async () => {
  await openEvent(
    { ...EVENT, time_zone: 'Asia/Manila', date: '2027-03-06', organiser: 'Northfield PTA', frozen_at: '2027-03-06T04:40:00Z', entry_count: 409 },
    {},
    '/events/e1?tab=rounds',
  )
  const hero = (await screen.findByRole('heading', { level: 1, name: 'Spring Fair' })).closest('section') as HTMLElement
  expect(hero.textContent).toContain('409 entries of 3,000')
  expect(hero.textContent).toContain('Sat 6 Mar 2027 · Run by Northfield PTA')
  expect(within(hero).getByText('List locked in').parentElement?.textContent).toContain('List locked in · 6 Mar, 12:40')
  expect(within(hero).getByText('list fingerprint')).toBeTruthy()
})

test('the Rounds tab points to the console to edit rounds not started, and only while there are any', async () => {
  const round = { prize: 'Hamper', winners: 2, batch_size: 2, alternates: 2, prior_winners: 'EXCLUDE', live_view: true, reveal_mode: 'batch' }
  const started = { ...round, number: 1, drawn: 2, eligible: 10, batches: [{ round: 1, batch: 1, status: 'REVEALED' }] }
  const rounds = ok([
    { ...round, number: 1 },
    { ...round, number: 2 },
  ])
  await openEvent(
    EVENT,
    {
      'GET /events/e1/rounds': rounds,
      'GET /events/e1/rounds/1': ok(started),
      'GET /events/e1/rounds/2': ok({ ...round, number: 2, drawn: 0, eligible: 8, batches: [] }),
    },
    '/events/e1?tab=rounds',
  )
  const edit = await screen.findByRole('link', { name: 'Edit rounds not started in the console' })
  expect(edit.getAttribute('href')).toBe('/events/e1/console')
  cleanup()

  await openEvent(
    EVENT,
    {
      'GET /events/e1/rounds': ok([{ ...round, number: 1 }]),
      'GET /events/e1/rounds/1': ok(started),
    },
    '/events/e1?tab=rounds',
  )
  await screen.findByRole('heading', { name: 'Round 1 · Hamper', level: 3 })
  await waitFor(() => expect(document.querySelector('.event-round__state')).not.toBeNull())
  expect(screen.queryByRole('link', { name: 'Edit rounds not started in the console' })).toBeNull()
})

test('the entries table sets each ID in the mono type, like every other ID', async () => {
  await openEvent(
    EVENT,
    { 'GET /events/e1/entries': ok({ total: 1, frozen: true, entries: [{ position: 0, id: 'GB-0001', label: 'Ana', row: 2 }] }) },
    '/events/e1?tab=entries',
  )
  const id = await screen.findByRole('cell', { name: 'GB-0001' })
  expect(id.classList.contains('mono')).toBe(true)
  expect(screen.getByRole('cell', { name: 'Ana' }).classList.contains('mono')).toBe(false)
})
