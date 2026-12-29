import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { roundTime } from '../public/drand'
import type { PublicEvent, PublicIndex, PublicResult, PublicRound } from '../public/publicApi'
import { SLEEP_AFTER_MS, usePublicState } from '../public/usePublicState'
import { routes } from '../routes'
import { fakeApi, ok, type Replies } from '../test/fakeApi'
import { formatBeacon, isDue, recordOf, replacedBefore, roundSummary, voidWords, waitingWords } from './record'

const ids = (...n: number[]) => n.map((i) => `GB-${String(i).padStart(4, '0')}`)

const result = (seq: number, overrides: Partial<PublicResult> = {}): PublicResult => ({
  seq,
  round: 1,
  batch: 1,
  status: 'REVEALED',
  commitment: { beaconRound: 8412907, batchSize: 3 },
  commitmentHash: `4e1a${'0'.repeat(56)}c09f`,
  beacon: { round: 8412907, randomness: 'ab' },
  winners: ids(87, 311, 502),
  replacements: [],
  voidReason: null,
  ...overrides,
})

const ROUNDS: PublicRound[] = [
  { round: 1, prize: 'Raffle prizes', winners: 3, batchSize: 3, priorWinners: 'EXCLUDE', liveView: true },
  { round: 2, prize: 'Door prizes', winners: 6, batchSize: 3, priorWinners: 'EXCLUDE', liveView: true },
  { round: 3, prize: 'Grand prize', winners: 1, batchSize: 1, priorWinners: 'INCLUDE', liveView: true },
]

/** Round 1 drawn; round 2: batch 1 redrawn, batch 2 voided by the owner and locked in again. */
const RESULTS = [
  result(10),
  result(12, {
    round: 2,
    winners: ids(412, 904, 1277),
    replacements: [{ entryId: 'GB-0251', replacedBy: 'GB-0412', reason: 'not here' }],
  }),
  result(14, { round: 2, batch: 2, status: 'VOIDED', winners: ids(340, 871, 1015), voidReason: 'wrong prizes' }),
  result(16, { round: 2, batch: 2, status: 'COMMITTED', beacon: null, winners: [], commitment: { beaconRound: 99999999, batchSize: 3 } }),
]

const INDEX: PublicIndex = {
  version: 16,
  rounds: ROUNDS,
  batches: RESULTS.map((r) => ({ round: r.round, batch: r.batch, status: r.status, result: `/public/events/e1/results/${r.seq}` })),
}

const ABOUT: PublicEvent = {
  name: 'Spring Fair Raffle 2027',
  date: '2027-03-14',
  timeZone: 'Europe/London',
  organiser: 'PTA',
  entries: { count: 1284, poolRoot: `9f3c61d0a2e8${'0'.repeat(48)}7b14`, frozenAt: '2027-03-14T19:02:00Z' },
  logo: null,
  badge: true,
}

const results = Object.fromEntries(RESULTS.map((r) => [`/public/events/e1/results/${r.seq}`, r]))

describe('the record', () => {
  test('counts what happened, with every void and redraw', () => {
    const record = recordOf(INDEX, results)
    expect(record.stats).toEqual({ batches: 3, winners: 6, redraws: 1, voids: 1 })
    expect(record.rounds.map((r) => r.state)).toEqual(['complete', 'drawing', 'waiting'])
    expect(record.rounds[1].rows.map((r) => [r.batch, r.status, r.lockedInAgain])).toEqual([
      [1, 'REVEALED', false],
      [2, 'VOIDED', true],
      [2, 'COMMITTED', false],
    ])
  })

  test('says each round’s rules plainly', () => {
    const record = recordOf(INDEX, results)
    expect(roundSummary(record.rounds[0], true)).toBe('3 winners · 1 batch · all entries could win')
    expect(roundSummary(record.rounds[1], false)).toBe('6 winners · 3 per batch · earlier winners left out · in progress')
    const held = { ...record.rounds[1], round: { ...ROUNDS[1], liveView: false } }
    expect(roundSummary(held, false)).toContain('winners published when the round ends')
    expect(roundSummary(record.rounds[2], false)).toBe('1 winner · 1 batch · earlier winners could win again')
  })

  test('a redraw of a redraw keeps the whole chain', () => {
    const row = recordOf(INDEX, results).rounds[1].rows[0]
    const chained = {
      ...row,
      replacements: [
        { entryId: 'GB-0001', replacedBy: 'GB-0005', reason: 'not here' },
        { entryId: 'GB-0005', replacedBy: 'GB-0007', reason: 'left early' },
      ],
    }
    expect(replacedBefore(chained, 'GB-0007')).toEqual(['GB-0001', 'GB-0005'])
    expect(replacedBefore(chained, 'GB-0904')).toEqual([])
  })

  test('only a batch about to be revealed asks the server often', () => {
    const committed = recordOf(INDEX, results).rounds[1].rows[2]
    const due = roundTime(committed.beaconRound)
    expect(isDue(committed, due - 5000)).toBe(true)
    expect(isDue(committed, due + 20_000)).toBe(true) // the reveal is a moment late
    expect(isDue(committed, due + 60_000)).toBe(false) // held until the round ends, or left
    expect(isDue({ ...committed, status: 'REVEALED' }, due - 5000)).toBe(false)
  })

  test('a batch counts down to its random number, then says it is drawing or held', () => {
    const row = recordOf(INDEX, results).rounds[1].rows[2]
    const at = roundTime(row.beaconRound)
    expect(waitingWords(row, ROUNDS[1], at - 7400)).toBe('Drawing in 8 s')
    expect(waitingWords(row, { ...ROUNDS[1], liveView: false }, at + 1000)).toBe('Drawn · shown when the round ends')
    expect(waitingWords(row, ROUNDS[1], at + 1000)).toBe('Drawing…')
  })

  test('a void the server made is said in plain words', () => {
    expect(voidWords('BeaconUnavailable')).toEqual({ text: 'the random number didn’t arrive in time', by: 'glassbowl' })
    expect(voidWords('wrong prizes')).toEqual({ text: 'wrong prizes', by: 'owner' })
  })
})

// --- the page ----------------------------------------------------------------------------

function publicApi(more: Replies = {}) {
  return fakeApi({
    'GET /health': ok({ status: 'ok' }),
    'GET /public/events/e1': ok(ABOUT),
    'GET /public/events/e1/version': ok({ version: 16, index: '/public/events/e1/versions/16' }),
    'GET /public/events/e1/versions/16': ok(INDEX),
    ...Object.fromEntries(RESULTS.map((r) => [`GET /public/events/e1/results/${r.seq}`, ok(r)])),
    'GET /public/events/e1/entries': ok(
      ids(1, 87, 251, 340, 412, 999).map((id) => ({ id, privateHash: 'aa', leafHash: 'bb' })),
    ),
    ...more,
  })
}

function open(path = '/v/e1') {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)
}

beforeEach(() => vi.unstubAllGlobals())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

test('anyone sees the rounds, batches, proofs, redraws and voids, with the void count up top', async () => {
  const calls = publicApi()
  open()
  await screen.findByRole('heading', { name: 'Spring Fair Raffle 2027', level: 1 })
  expect(calls.some((call) => call.path === '/me')).toBe(false) // nobody's account is asked for
  expect(screen.getByText('Sunday 14 March 2027 · run by PTA · 1,284 entries · 3 rounds · updated after every batch')).toBeDefined()

  await screen.findByText('set-aside batch')
  const stat = (label: string) => screen.getByText(label).closest('div')!.querySelector('dd')!.textContent
  expect(stat('batches drawn')).toBe('3')
  expect(stat('winners')).toBe('6')
  expect(stat('redraw, with its reason')).toBe('1')
  expect(stat('set-aside batch')).toBe('1')
  expect(screen.getByText('Who decides disqualifications')).toBeDefined()

  const round2 = screen.getByRole('region', { name: 'Round 2 · Door prizes' })
  const rows = within(round2).getAllByRole('row').slice(1)
  expect(rows).toHaveLength(3)
  expect(rows[0].textContent).toContain('sha256 4e1a…c09f')
  expect(rows[0].textContent).toContain('quicknet #8 412 907')
  expect(rows[0].textContent).toContain('GB-0251 replaced by  → GB-0412, GB-0904, GB-1277')
  expect(within(rows[0]).getByRole('link', { name: `quicknet #${formatBeacon(8412907)}` }).getAttribute('href')).toBe(
    'https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/8412907',
  )
  expect(within(rows[0]).getByText('Redraw · not here')).toBeDefined()
  expect(within(rows[1]).getByText('Void · wrong prizes')).toBeDefined()
  expect(within(rows[2]).getByText(/^Drawing in \d+ s$/)).toBeDefined()
  // Waiting for its random number: drand has nothing to show yet, so no link, and no winners.
  expect(within(rows[2]).queryByRole('link')).toBeNull()
  expect(within(rows[2]).getByText('—')).toBeDefined()
  expect(
    within(round2).getByText(
      'Batch 1 · Redraw: GB-0251 was replaced (the organiser’s reason: “not here”). GB-0412 was the next in the locked-in order.',
    ),
  ).toBeDefined()
  expect(
    within(round2).getByText(
      'Batch 2 · Set aside (the owner’s reason: “wrong prizes”). Its winners stay listed above but don’t count. Batch 2 was locked in again, with a new random number.',
    ),
  ).toBeDefined()
  expect(screen.getByText('Round 3 · Grand prize — not drawn yet.')).toBeDefined()
})

test('the full record downloads as a file, not a page of JSON', async () => {
  const calls = publicApi({ 'GET /public/events/e1/bundle': ok({ version: 1 }) })
  const made: Blob[] = []
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => (made.push(blob), 'blob:x'), revokeObjectURL: () => {} }))
  const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  open()
  await screen.findByText('set-aside batch')
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Download the full record/ })))
  expect(calls.some((c) => c.path === '/public/events/e1/bundle')).toBe(true)
  expect(made).toHaveLength(1)
  expect(clicked).toHaveBeenCalledOnce()
  clicked.mockRestore()
})

test('a batch voided before its reveal says its number wasn’t used', async () => {
  const unused = result(14, { round: 2, batch: 2, status: 'VOIDED', beacon: null, winners: [], voidReason: 'BeaconUnavailable' })
  publicApi({ 'GET /public/events/e1/results/14': ok(unused) })
  open()
  const round2 = await screen.findByRole('region', { name: 'Round 2 · Door prizes' })
  const rows = within(round2).getAllByRole('row').slice(1)
  expect(rows[1].textContent).toContain(`quicknet #${formatBeacon(8412907)} · not used`)
  expect(within(rows[1]).queryByRole('link')).toBeNull()
  expect(
    within(round2).getByText(/the random number didn’t arrive in time, so Glassbowl set it aside\). Nothing was drawn\./),
  ).toBeDefined()
})

test('the details are asked for again after a failure, and once the list is locked in', async () => {
  let asked = 0
  let version = 16
  publicApi({
    'GET /public/events/e1': () => {
      asked += 1
      if (asked === 1) return { status: 503 }
      return ok(asked === 2 ? { ...ABOUT, entries: null } : ABOUT)
    },
    'GET /public/events/e1/version': () => ok({ version, index: `/public/events/e1/versions/${version}` }),
    'GET /public/events/e1/versions/17': ok({ ...INDEX, version: 17 }),
  })
  open()
  await screen.findByText('The organiser hasn’t locked in the entry list yet. The record starts when they do.')
  version = 17
  await screen.findByText('sha256 9f3c 61d0 a2e8 … 7b14', {}, { timeout: 4000 })
  expect(asked).toBe(3)
})

test('find your ID: loads the list only when asked, and says whether it won', async () => {
  const calls = publicApi()
  open()
  await screen.findByText('set-aside batch')
  expect(screen.getByText(/1,284 entries, locked in before the first draw on 14 March 2027 at 19:02/)).toBeDefined()
  expect(screen.getByText('sha256 9f3c 61d0 a2e8 … 7b14')).toBeDefined()
  expect(calls.some((c) => c.path.endsWith('/entries'))).toBe(false)

  const field = screen.getByLabelText('Find your ID')
  expect(field.getAttribute('placeholder')).toBe('The ID on your ticket') // no example in another event's format
  const find = async (id: string) => {
    fireEvent.change(field, { target: { value: id } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Find' })))
  }
  await find('gb-0412')
  expect(await screen.findByText('GB-0412 is in the list. It won in Round 2 · Batch 1.')).toBeDefined()
  await find('GB-0251')
  expect(screen.getByText('GB-0251 is in the list. It was drawn in Round 2 · Batch 1, then redrawn: “not here”.')).toBeDefined()
  await find('GB-0340')
  expect(screen.getByText('GB-0340 is in the list. It was drawn in Round 2 · Batch 2, which was set aside (wrong prizes).')).toBeDefined()
  await find('GB-0999')
  expect(screen.getByText('GB-0999 is in the list. It hasn’t been drawn.')).toBeDefined()
  await find('GB-4242')
  expect(screen.getByText('There’s no GB-4242 in the list. Check the ID on your ticket.')).toBeDefined()
  expect(calls.filter((c) => c.path.endsWith('/entries'))).toHaveLength(1)
})

test('before the list is locked in, the page says the record starts then', async () => {
  publicApi({
    'GET /public/events/e1': ok({ ...ABOUT, entries: null }),
    'GET /public/events/e1/version': ok({ version: 0, index: '/public/events/e1/versions/0' }),
    'GET /public/events/e1/versions/0': ok({ version: 0, rounds: [], batches: [] }),
  })
  open()
  await screen.findByText('The organiser hasn’t locked in the entry list yet. The record starts when they do.')
})

test('a page left open stops asking after a long quiet spell, and asks again when used', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  let first = true
  const calls = publicApi({
    // The real server answers 304 while the version is the one the page sent.
    'GET /public/events/e1/version': () => {
      if (!first) return { status: 304 }
      first = false
      return ok({ version: 16, index: '/public/events/e1/versions/16' })
    },
  })
  const polls = () => calls.filter((c) => c.path.endsWith('/version')).length
  const { result: state } = renderHook(() => usePublicState('e1', { every: true, sleeps: true }))
  await act(() => vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS + 10 * 60_000))
  expect(state.current.asleep).toBe(true)
  const asleepAt = polls()
  await act(() => vi.advanceTimersByTimeAsync(60 * 60_000))
  expect(polls()).toBe(asleepAt)
  await act(async () => {
    window.dispatchEvent(new Event('pointerdown'))
    await vi.advanceTimersByTimeAsync(10)
  })
  expect(polls()).toBe(asleepAt + 1)
  expect(state.current.asleep).toBe(false)
})

test('a wrong link says so', async () => {
  publicApi({
    'GET /public/events/e1': { status: 404 },
    'GET /public/events/e1/version': { status: 404 },
  })
  open()
  await screen.findByText(/There’s no public record at this address/)
})
