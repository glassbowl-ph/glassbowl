import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { roundTime } from '../public/drand'
import type { PublicEvent, PublicIndex, PublicResult, PublicRound } from '../public/publicApi'
import { SLEEP_AFTER_MS, usePublicState } from '../public/usePublicState'
import { routerAt } from '../test/router'
import { fakeApi, ok, type Replies } from '../test/fakeApi'
import {
  asideMarks,
  batchLabel,
  dueUntil,
  heldForGood,
  isDue,
  privateDeletedLine,
  recordOf,
  replacedBefore,
  roundSummary,
  voidWords,
  waitingWords,
} from './record'

/** A round's batches, one ticket each. */
const batchesOf = (round: HTMLElement) => Array.from(round.querySelectorAll<HTMLElement>('.audit-batches > li'))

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
  privateDeleted: null,
  closed: false,
  released: false,
  logo: null,
  badge: true,
}

/** Summary contexts for a round that isn't the first, on an open event and on a closed one. */
const OPEN = { first: false, closed: false, released: false }
const CLOSED = { first: false, closed: true, released: false }
const RELEASED = { first: false, closed: true, released: true }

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

  test('names a batch set aside and the one locked in in its place, in one pass', () => {
    const record = recordOf(INDEX, results)
    expect(record.rows.map((r) => r.index)).toEqual([0, 1, 2, 3])
    expect(record.rows.map((r) => r.tag)).toEqual([null, null, 'Batch 2 (set aside)', 'Batch 2 (locked in again)'])
    const b = (round: number, batch: number, status: string) => ({ round, batch, status })
    // Set aside twice under one number, then drawn; another number set aside and left; a batch
    // with the same number in another round is unrelated.
    expect(
      asideMarks([b(1, 1, 'VOIDED'), b(2, 1, 'REVEALED'), b(1, 1, 'VOIDED'), b(1, 1, 'REVEALED'), b(1, 2, 'VOIDED')]),
    ).toEqual([
      { mark: 'aside', lockedInAgain: true },
      { mark: null, lockedInAgain: false },
      { mark: 'aside', lockedInAgain: true },
      { mark: 'again', lockedInAgain: false },
      { mark: 'aside', lockedInAgain: false },
    ])
    expect(batchLabel(3, 'aside')).toBe('Batch 3 (set aside)')
    expect(batchLabel(3, 'again')).toBe('Batch 3 (locked in again)')
    expect(batchLabel(3, null)).toBeNull()
  })

  test('the page asks often until the last locked-in batch stops being due', () => {
    const { rows } = recordOf(INDEX, results)
    const until = dueUntil(rows)!
    expect(rows.some((row) => isDue(row, until - 1))).toBe(true)
    expect(rows.some((row) => isDue(row, until))).toBe(false)
    expect(dueUntil(rows.filter((row) => row.status !== 'COMMITTED'))).toBeNull()
  })

  test('says each round’s rules plainly', () => {
    const record = recordOf(INDEX, results)
    expect(roundSummary(record.rounds[0], { first: true, closed: false, released: false })).toBe('3 winners · 1 batch · all entries could win')
    expect(roundSummary(record.rounds[1], OPEN)).toBe('6 winners · 3 per batch · earlier winners left out · in progress')
    const held = { ...record.rounds[1], round: { ...ROUNDS[1], liveView: false } }
    expect(roundSummary(held, OPEN)).toContain('winners published when the round ends')
    expect(roundSummary(record.rounds[2], OPEN)).toBe('1 winner · 1 batch · earlier winners could win again')
  })

  test('a round left part drawn on a closed event says it stopped, not that it’s in progress', () => {
    const record = recordOf(INDEX, results)
    expect(roundSummary(record.rounds[1], CLOSED)).toBe(
      '6 winners · 3 per batch · earlier winners left out · stopped: the organiser closed this event',
    )
  })

  test('a closed event’s part-drawn round with live view off doesn’t promise its winners, and its batches are held', () => {
    const record = recordOf({ ...INDEX, rounds: ROUNDS.map((r) => (r.round === 2 ? { ...r, liveView: false } : r)) }, results)
    expect(roundSummary(record.rounds[1], CLOSED)).toBe(
      '6 winners · 3 per batch · earlier winners left out · stopped: the organiser closed this event; drawn batches aren’t published',
    )
    expect([...heldForGood(record)]).toEqual(record.rounds[1].rows.filter((row) => row.status === 'COMMITTED').map((row) => row.index))
    expect(heldForGood(recordOf(INDEX, results)).size).toBe(0) // live view on: still drawn live
  })

  test('a closed event whose closure is on the record publishes its live-off round’s batches as they’re drawn', () => {
    const record = recordOf({ ...INDEX, rounds: ROUNDS.map((r) => (r.round === 2 ? { ...r, liveView: false } : r)) }, results)
    expect(roundSummary(record.rounds[1], RELEASED)).toBe(
      '6 winners · 3 per batch · earlier winners left out · stopped: the organiser closed this event',
    )
    const row = record.rounds[1].rows[2]
    const at = roundTime(row.beaconRound)
    expect(waitingWords(row, record.rounds[1].round, at + 1000, true)).toBe('Locked in · public random number #99,999,999 arriving now…')
  })

  test('dates an early deletion in the event’s time zone, or in UTC saying so', () => {
    const deleted = { at: '2027-04-19T23:30:00Z', reason: 'owner' } as const
    expect(privateDeletedLine(deleted, 'Europe/London')).toBe(
      '20 April 2027: the organiser deleted names and private columns. IDs and fingerprints are unchanged, so every draw still checks.',
    )
    expect(privateDeletedLine({ ...deleted, reason: 'account deleted' }, null)).toBe(
      '19 April 2027 UTC: the organiser closed their account, so names and private columns were deleted. IDs and fingerprints are unchanged, so every draw still checks.',
    )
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

  test('a batch waits for its public random number, then says it is arriving or held', () => {
    const row = recordOf(INDEX, results).rounds[1].rows[2]
    const at = roundTime(row.beaconRound)
    expect(waitingWords(row, ROUNDS[1], at - 7400, false)).toBe('Locked in · waiting for public random number #99,999,999')
    expect(waitingWords(row, { ...ROUNDS[1], liveView: false }, at + 1000, false)).toBe('Drawn · shown when the round ends')
    expect(waitingWords(row, ROUNDS[1], at + 1000, false)).toBe('Locked in · public random number #99,999,999 arriving now…')
  })

  test('a void the server made is said in plain words', () => {
    expect(voidWords('BeaconUnavailable')).toEqual({ text: 'its public random number didn’t arrive in time', by: 'glassbowl' })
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

const NO_SUCH_RECORD = {
  'GET /public/events/e1': { status: 404 },
  'GET /public/events/e1/version': { status: 404 },
}

async function open(path = '/v/e1') {
  render(<RouterProvider router={await routerAt(path)} />)
}

beforeEach(() => vi.unstubAllGlobals())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

test('anyone sees the rounds, batches, proofs, redraws and voids, with the void count up top', async () => {
  const calls = publicApi()
  await open()
  await screen.findByRole('heading', { name: 'Spring Fair Raffle 2027', level: 1 })
  expect(calls.some((call) => call.path === '/me')).toBe(false) // nobody's account is asked for
  expect(document.title).toBe('Spring Fair Raffle 2027 · public record · Glassbowl')
  expect(screen.getByText('Sunday 14 March 2027 · run by PTA · 1,284 entries · 3 rounds · updated after every batch')).toBeDefined()

  await screen.findByText('batch set aside')
  const stat = (label: string) => screen.getByText(label).closest('div')!.querySelector('dd')!.textContent
  expect(stat('batches drawn')).toBe('3')
  expect(stat('winners')).toBe('6')
  expect(stat('redraw, with its reason')).toBe('1')
  expect(stat('batch set aside')).toBe('1')
  expect(screen.getByText('Who decides disqualifications')).toBeDefined()

  const round2 = screen.getByRole('region', { name: 'Round 2 · Door prizes' })
  const rows = batchesOf(round2)
  expect(rows).toHaveLength(3)
  // The commitment under the projector's name for it, cut the same way.
  const lockedIn = within(rows[0]).getByText('Locked in', { selector: 'abbr' }).closest('div')!
  expect(lockedIn.querySelector('dd')!.textContent).toBe('4e1a…c09f')
  expect(rows[0].textContent).toContain('drand round #8,412,907')
  expect(rows[0].textContent).toContain('GB-0251 redrawn, replaced by →GB-0412')
  expect(within(rows[0]).getByRole('link', { name: 'drand round #8,412,907' }).getAttribute('href')).toBe(
    'https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/8412907',
  )
  expect(within(rows[0]).getByText('Drawn')).toBeDefined()
  expect(within(rows[0]).getByText('1 redraw')).toBeDefined()
  expect(within(rows[1]).getByText('Set aside')).toBeDefined()
  // Waiting for its random number: drand has nothing to show yet, so no link, and no winners.
  expect(within(rows[2]).getByText('Locked in', { selector: '.badge' })).toBeDefined()
  expect(within(rows[2]).getByText('not out yet')).toBeDefined()
  expect(within(rows[2]).queryByRole('link')).toBeNull()
  expect(within(rows[2]).getByRole('list', { name: '3 winners to come' }).textContent).toBe('')
  expect(
    within(round2).getByText(
      'Batch 1 · Redraw: GB-0251 was replaced (the organiser’s reason: “not here”). GB-0412 was the next in the locked-in order.',
    ),
  ).toBeDefined()
  expect(
    within(round2).getByText(
      'Batch 2 · Set aside: the organiser’s reason: “wrong prizes”. Its winners stay listed above but don’t count. It was locked in again, with a new public random number.',
    ),
  ).toBeDefined()
  expect(screen.getByText('Round 3 · Grand prize · 1 winner · not drawn yet')).toBeDefined()
  // How the batches are drawn, once, under the first round's subtitle.
  const how = within(screen.getByRole('region', { name: 'Round 1 · Raffle prizes' })).getByText(/^Each batch is locked in first/)
  expect(how.previousElementSibling?.classList).toContain('audit-round__head')
  expect(within(how).getByRole('link', { name: 'How this works' }).getAttribute('href')).toBe('/how-it-works')
  expect(within(round2).queryByText(/^Each batch is locked in first/)).toBeNull()
})

test('a batch set aside, and the one locked in in its place, each say which is which, without alarm colours', async () => {
  publicApi()
  await open()
  const round2 = await screen.findByRole('region', { name: 'Round 2 · Door prizes' })
  const [, aside, again] = batchesOf(round2)
  expect(within(aside).getByRole('heading', { name: 'Batch 2 (set aside)', level: 3 })).toBeDefined()
  expect(within(again).getByRole('heading', { name: 'Batch 2 (locked in again)', level: 3 })).toBeDefined()
  expect(aside.classList).toContain('audit-batch--aside')
  expect(within(aside).getByText('Set aside').classList).toContain('badge--aside')
  expect(within(aside).getByText(/^Set aside by the organiser: “wrong prizes”\./)).toBeDefined()
  // Its winners don't count, so they aren't gold.
  expect(aside.querySelector('.winner-ball')).toBeNull()
  expect(screen.getByText('batch set aside').closest('.audit-stat')?.classList).toContain('audit-stat--aside')
  expect(within(round2).getByText('1 batch drawn · 1 set aside · 1 locked in')).toBeDefined()
})


test('the full record downloads as a file, not a page of JSON', async () => {
  const calls = publicApi({ 'GET /public/events/e1/bundle': ok({ version: 1 }) })
  const made: Blob[] = []
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => (made.push(blob), 'blob:x'), revokeObjectURL: () => {} }))
  const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  await open()
  await screen.findByText('batch set aside')
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Download the full record/ })))
  expect(calls.some((c) => c.path === '/public/events/e1/bundle')).toBe(true)
  expect(made).toHaveLength(1)
  expect(clicked).toHaveBeenCalledOnce()
  clicked.mockRestore()
})

test('a batch voided before its reveal says its number wasn’t used', async () => {
  const unused = result(14, { round: 2, batch: 2, status: 'VOIDED', beacon: null, winners: [], voidReason: 'BeaconUnavailable' })
  publicApi({ 'GET /public/events/e1/results/14': ok(unused) })
  await open()
  const round2 = await screen.findByRole('region', { name: 'Round 2 · Door prizes' })
  const rows = batchesOf(round2)
  expect(rows[1].textContent).toContain('drand round #8,412,907not used')
  expect(within(rows[1]).queryByRole('link')).toBeNull()
  expect(
    within(rows[1]).getByText(
      'Set aside: its public random number didn’t arrive in time, so the batch was locked in again with a new one. Nothing was drawn from it, and nobody won or lost a place.',
    ),
  ).toBeDefined()
  expect(within(round2).getByText(/its public random number didn’t arrive in time \(drand round #8,412,907\)\. Nothing was drawn from it\./)).toBeDefined()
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
  await open()
  await screen.findByText('The organiser hasn’t locked in the entry list yet. The record starts when they do.')
  version = 17
  await screen.findByText('sha256 9f3c 61d0 a2e8 … 7b14', {}, { timeout: 4000 })
  expect(asked).toBe(3)
})

test('while the details load, the title keeps its name over a placeholder, and the ticket check is a placeholder', async () => {
  publicApi()
  const fetchStub = globalThis.fetch
  // The details never answer, so they stay loading.
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
    url.endsWith('/public/events/e1') ? new Promise<Response>(() => {}) : fetchStub(url, init),
  )
  await open()
  const title = await screen.findByRole('heading', { name: 'Raffle record', level: 1 })
  expect(title.querySelector('.skeleton')).not.toBeNull()
  const placeholder = screen.getByLabelText('Loading the ticket check')
  expect(placeholder.getAttribute('aria-busy')).toBe('true')
  expect(screen.queryByRole('form', { name: 'Check your ticket' })).toBeNull()
})

/** A server whose details fail (503) until told otherwise, and whose next ask can be held back
 * to see the page while it's out. */
function detailsThatFail(more: Replies = {}) {
  let answer: 'fail' | 'ok' = 'fail'
  let holding = false
  let release: (() => void) | null = null
  const calls = publicApi({ 'GET /public/events/e1': () => (answer === 'ok' ? ok(ABOUT) : { status: 503 }), ...more })
  const fetchStub = globalThis.fetch
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    if (!holding || !url.endsWith('/public/events/e1')) return fetchStub(url, init)
    return new Promise<Response>((resolve) => {
      release = () => resolve(fetchStub(url, init))
    })
  })
  return {
    asked: () => calls.filter((c) => c.path === '/public/events/e1').length,
    holdNext: () => {
      holding = true
    },
    answer: async (next: 'fail' | 'ok') => {
      answer = next
      holding = false
      await act(async () => release?.())
    },
  }
}

/** Opens the record and waits until it has loaded with its details failed; the status region. */
async function openWithFailedDetails() {
  await open()
  await screen.findByText('batch set aside') // the record has loaded
  const status = document.querySelector<HTMLElement>('.audit-status')!
  expect(status.getAttribute('role')).toBe('status')
  await within(status).findByText('Some of this record didn’t load.')
  return status
}

test('details that failed say so in the status region, with Try again, under the title’s placeholder', async () => {
  detailsThatFail()
  const status = await openWithFailedDetails()
  expect(within(status).getByRole('button', { name: 'Try again' })).toBeDefined()
  expect(screen.getByRole('heading', { name: 'Raffle record', level: 1 })).toBeDefined()
  expect(screen.getByLabelText('Loading the ticket check')).toBeDefined()
})

test('failed details are not asked for again on their own, however long the page stays open', async () => {
  const server = detailsThatFail()
  await openWithFailedDetails()
  const asked = server.asked()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000))
  } finally {
    vi.useRealTimers()
  }
  expect(server.asked()).toBe(asked)
})

test('Try again says it is trying, then shows the ticket check and moves focus to the title', async () => {
  const server = detailsThatFail()
  const status = await openWithFailedDetails()
  const asked = server.asked()
  server.holdNext()
  const button = within(status).getByRole('button', { name: 'Try again' })
  button.focus()
  fireEvent.click(button)
  await within(status).findByText('Trying again…')
  expect(button.getAttribute('aria-disabled')).toBe('true')
  expect(document.activeElement).toBe(button) // still focusable while the request is out

  await server.answer('ok')
  await screen.findByRole('form', { name: 'Check your ticket' })
  expect(server.asked()).toBe(asked + 1)
  const title = screen.getByRole('heading', { name: 'Spring Fair Raffle 2027', level: 1 })
  await waitFor(() => expect(document.activeElement).toBe(title))
  expect(within(status).queryByText(/didn’t load|Trying again/)).toBeNull()
})

test('a second failure after Try again puts the note back, so it is announced again', async () => {
  const server = detailsThatFail()
  const status = await openWithFailedDetails()
  const asked = server.asked()
  server.holdNext()
  fireEvent.click(within(status).getByRole('button', { name: 'Try again' }))
  await within(status).findByText('Trying again…')
  expect(within(status).queryByText('Some of this record didn’t load.')).toBeNull()

  await server.answer('fail')
  await within(status).findByText('Some of this record didn’t load.')
  expect(server.asked()).toBe(asked + 1)
  expect(within(status).getByRole('button', { name: 'Try again' }).getAttribute('aria-disabled')).toBeNull()
  expect(screen.getByLabelText('Loading the ticket check')).toBeDefined()
})

test('offline, the details note and Try again give way to the connection alert', async () => {
  let down = false
  detailsThatFail({
    'GET /public/events/e1/version': () => (down ? { status: 502 } : ok({ version: 16, index: '/public/events/e1/versions/16' })),
  })
  const status = await openWithFailedDetails()
  down = true
  await within(status).findByText(/Glassbowl can’t be reached right now/, {}, { timeout: 4000 })
  expect(within(status).queryByText('Some of this record didn’t load.')).toBeNull()
  expect(within(status).queryByRole('button', { name: 'Try again' })).toBeNull()
})

test('find your ID: loads the list only when asked, and says whether it won', async () => {
  const calls = publicApi()
  await open()
  await screen.findByText('batch set aside')
  expect(screen.getByText(/1,284 entries, locked in before the first draw on 14 March 2027 at 19:02/)).toBeDefined()
  expect(screen.getByText('sha256 9f3c 61d0 a2e8 … 7b14')).toBeDefined()
  expect(calls.some((c) => c.path.endsWith('/entries'))).toBe(false)

  // Worded apart from Check your ticket at the top, so the two don't read as the same box twice.
  const field = screen.getByLabelText('Find an ID in the list')
  expect(field.getAttribute('placeholder')).toBe('Any entry’s ID') // no example in another event's format
  const find = async (id: string) => {
    fireEvent.change(field, { target: { value: id } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Find' })))
  }
  await find('gb-0412')
  const won = await screen.findByText('GB-0412 is in the list. It won in Round 2 · Door prizes, Batch 1.')
  // A win reads as one first: a bold headline before the details.
  expect(won.closest('.audit-answer')?.textContent).toMatch(/^GB-0412 won/)
  // "See the batch" jumps to the row it was drawn in.
  const see = within(won.closest('.audit-answer') as HTMLElement).getByRole('link', { name: 'See the batch' })
  const round2 = screen.getByRole('region', { name: 'Round 2 · Door prizes' })
  expect(see.getAttribute('href')).toBe(`#${within(batchesOf(round2)[0]).getByRole('heading', { level: 3 }).id}`)
  // Once the list has loaded, its facts say what its IDs run from and to, as audit.html does.
  expect(screen.getByText(/^1,284 entries \(GB-0001 to GB-0999\), locked in before the first draw/)).toBeDefined()
  await find('GB-0251')
  expect(screen.getByText('GB-0251 is in the list. It was drawn in Round 2 · Door prizes, Batch 1, then redrawn: “not here”.')).toBeDefined()
  await find('GB-0340')
  expect(screen.getByText('GB-0340 is in the list. It was drawn in Round 2 · Door prizes, Batch 2, which was set aside (wrong prizes).')).toBeDefined()
  expect(screen.getByRole('link', { name: 'See the batch' }).getAttribute('href')).toBe('#batch-2')
  await find('gb 87')
  expect(screen.getByText('GB-0087 is in the list. It won in Round 1 · Raffle prizes, Batch 1.')).toBeDefined()
  await find('GB-0999')
  expect(screen.getByText('GB-0999 is in the list. It hasn’t been drawn.')).toBeDefined()
  expect(document.querySelector('.audit-answer__headline')).toBeNull() // no headline without a win
  expect(screen.queryByRole('link', { name: 'See the batch' })).toBeNull() // never drawn: nowhere to go
  await find('GB-4242')
  expect(screen.getByText('There’s no GB-4242 in the list: IDs run from GB-0001 to GB-0999. Check the ID on your ticket.')).toBeDefined()
  await find('hello')
  expect(screen.getByText('“hello” doesn’t look like a ticket ID. IDs look like GB-0001.')).toBeDefined()
  expect(calls.filter((c) => c.path.endsWith('/entries'))).toHaveLength(1)
})

test('before the list is locked in, the page says the record starts then', async () => {
  publicApi({
    'GET /public/events/e1': ok({ ...ABOUT, entries: null }),
    'GET /public/events/e1/version': ok({ version: 0, index: '/public/events/e1/versions/0' }),
    'GET /public/events/e1/versions/0': ok({ version: 0, rounds: [], batches: [] }),
  })
  await open()
  await screen.findByText('The organiser hasn’t locked in the entry list yet. The record starts when they do.')
})

test('a closed event’s record says no more draws will happen, and why rounds won’t finish', async () => {
  publicApi({ 'GET /public/events/e1': ok({ ...ABOUT, closed: true }) })
  await open()
  await screen.findByText('Sunday 14 March 2027 · run by PTA · 1,284 entries · 3 rounds')
  expect(screen.getByText('The organiser closed this event, so no more draws will happen. Every draw on this record still checks.')).toBeDefined()
  expect(screen.getByText('Round 3 · Grand prize · 1 winner · not drawn: the organiser closed this event')).toBeDefined()
  const round2 = screen.getByRole('region', { name: 'Round 2 · Door prizes' })
  expect(within(round2).getByText(/stopped: the organiser closed this event$/)).toBeDefined()
  // A batch already locked in is still drawn, closed or not: the live link stays.
  expect(screen.getByRole('link', { name: 'Live · Round 2 · Batch 2 is locked in' })).toBeDefined()
})

/** Round 2 with live view off, and its locked-in batch due in two minutes; ``closed`` or not, and
 * ``released`` (the closure on the record) or not. */
function heldRound(closed: boolean, released = false) {
  const soon = Math.floor((Date.now() + 120_000 - roundTime(1)) / 3000) + 1
  const waiting = result(16, { round: 2, batch: 2, status: 'COMMITTED', beacon: null, winners: [], commitment: { beaconRound: soon, batchSize: 3, poolSize: 1280 } })
  const rounds = ROUNDS.map((r) => (r.round === 2 ? { ...r, liveView: false } : r))
  let first = true
  return publicApi({
    // As the real server: 304 while the version is the one the page sent, so nothing moves.
    'GET /public/events/e1/version': () => {
      if (!first) return { status: 304 }
      first = false
      return ok({ version: 16, index: '/public/events/e1/versions/16' })
    },
    'GET /public/events/e1': ok({ ...ABOUT, closed, released }),
    'GET /public/events/e1/versions/16': ok({ ...INDEX, rounds }),
    'GET /public/events/e1/results/16': ok(waiting),
  })
}

/** How often the page asks for the version over six seconds, once a minute has passed since it
 * opened: by then only a batch about to be revealed keeps it asking often. The timers must be fake
 * from before the page opens (``fakeClock``), so the polls it has already scheduled move too. */
async function pollsOnceQuiet(calls: { path: string }[]) {
  await act(() => vi.advanceTimersByTimeAsync(61_000))
  const before = calls.filter((c) => c.path.endsWith('/version')).length
  await act(() => vi.advanceTimersByTimeAsync(6000))
  return calls.filter((c) => c.path.endsWith('/version')).length - before
}

/** Fake timers that still run on their own, so the page loads as usual. ``afterEach`` restores them. */
const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true })

test('a closed event’s round with live view off promises nothing: its held batch isn’t live, linked or polled for', async () => {
  fakeClock()
  const calls = heldRound(true)
  await open()
  const round2 = await screen.findByRole('region', { name: 'Round 2 · Door prizes' })
  await within(round2).findByText(/stopped: the organiser closed this event; drawn batches aren’t published$/)
  expect(within(round2).queryByText(/winners published when the round ends/)).toBeNull()
  const held = batchesOf(round2)[2]
  expect(held.classList).not.toContain('audit-batch--live')
  expect(within(held).queryByText(/^0:0\d$/)).toBeNull()
  expect(screen.queryByText('Drawn · shown when the round ends')).toBeNull()
  expect(screen.queryByRole('link', { name: /^Live · / })).toBeNull()
  expect(await pollsOnceQuiet(calls)).toBeLessThanOrEqual(1)
  cleanup()
  vi.useRealTimers()

  // The same round on an open event waits for its number, and asks often meanwhile.
  fakeClock()
  const open_ = heldRound(false)
  await open()
  await screen.findByRole('link', { name: 'Live · Round 2 · Batch 2 is locked in' })
  expect(await pollsOnceQuiet(open_)).toBeGreaterThanOrEqual(3)
})

test('a closed event whose closure is on the record holds nothing back: its locked-in batch counts down live', async () => {
  fakeClock()
  const calls = heldRound(true, true)
  await open()
  const round2 = await screen.findByRole('region', { name: 'Round 2 · Door prizes' })
  await within(round2).findByText(/stopped: the organiser closed this event$/)
  expect(within(round2).queryByText(/drawn batches aren’t published/)).toBeNull()
  await screen.findByRole('link', { name: 'Live · Round 2 · Batch 2 is locked in' })
  const live = batchesOf(round2)[2]
  expect(live.classList).toContain('audit-batch--live')
  expect(within(live).getByText(/^\d:\d\d$/)).toBeDefined()
  expect(await pollsOnceQuiet(calls)).toBeGreaterThanOrEqual(3)
})

test('an event closed before any draw shows no draws to check: no stats, no check, no first draw', async () => {
  publicApi({
    'GET /public/events/e1': ok({ ...ABOUT, closed: true }),
    'GET /public/events/e1/version': ok({ version: 1, index: '/public/events/e1/versions/1' }),
    'GET /public/events/e1/versions/1': ok({ version: 1, rounds: ROUNDS, batches: [] }),
  })
  await open()
  await screen.findByText('The organiser closed this event before any draw, so nothing will be drawn.')
  expect(screen.queryByText(/Every draw on this record still checks/)).toBeNull()
  expect(screen.getByText('Round 1 · Raffle prizes · 3 winners · not drawn: the organiser closed this event')).toBeDefined()
  expect(screen.queryByText('batches drawn')).toBeNull()
  expect(screen.queryByText('Check the draws yourself')).toBeNull()
  expect(screen.getByText(/^1,284 entries, locked in on 14 March 2027/)).toBeDefined()
})

test('an event closed before its list was locked in says nothing will be drawn', async () => {
  publicApi({
    'GET /public/events/e1': ok({ ...ABOUT, entries: null, closed: true }),
    'GET /public/events/e1/version': ok({ version: 0, index: '/public/events/e1/versions/0' }),
    'GET /public/events/e1/versions/0': ok({ version: 0, rounds: [], batches: [] }),
  })
  await open()
  await screen.findByText('The organiser closed this event before locking in an entry list, so nothing will be drawn.')
})

test.each([
  ['owner', '20 April 2027: the organiser deleted names and private columns.'],
  ['account deleted', '20 April 2027: the organiser closed their account, so names and private columns were deleted.'],
] as const)('the entry list dates an early deletion and says who caused it (%s)', async (reason, said) => {
  publicApi({ 'GET /public/events/e1': ok({ ...ABOUT, privateDeleted: { at: '2027-04-20T09:00:00Z', reason } }) })
  await open()
  const line = await screen.findByText(`${said} IDs and fingerprints are unchanged, so every draw still checks.`)
  expect(line.closest('section')?.getAttribute('aria-labelledby')).toBe('entries-heading')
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
  publicApi(NO_SUCH_RECORD)
  await open()
  expect(await screen.findByRole('heading', { name: 'No record at this address', level: 1 })).toBeDefined()
  expect(document.title).toBe('Public record · Glassbowl')
  expect(screen.getByText('Public record')).toBeDefined()
  expect(document.querySelector('.missed-ball')).not.toBeNull()
  expect(screen.getByLabelText('Public record link')).toBeDefined() // as on Check a draw
  expect(screen.getByRole('button', { name: 'Open the record' })).toBeDefined()
  // Said once, in the field's hint, not again under the card.
  expect(screen.getAllByText(/ask the organiser/i)).toHaveLength(1)
  const elsewhere = screen.getByRole('navigation', { name: 'Or try' })
  expect(within(elsewhere).getAllByRole('link').map((link) => link.textContent)).toEqual(['How it works', 'Home']) // not Check a draw: its form is right above
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
})

test('a record that couldn’t load says it’s safe, offers Try again, and another link', async () => {
  publicApi({
    'GET /public/events/e1': { status: 500 },
    'GET /public/events/e1/version': { status: 500 },
  })
  await open()
  expect(await screen.findByRole('heading', { name: 'We couldn’t load this record', level: 1 }, { timeout: 4000 })).toBeDefined()
  expect(screen.getByText(/The record is stored safely, and nothing in it can be changed or removed\./)).toBeDefined()
  expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined()
  expect(screen.getByLabelText('Public record link')).toBeDefined() // as on Check a draw
  expect(screen.getAllByText(/ask the organiser/i)).toHaveLength(1)
  expect(document.querySelector('.still-bowl')).not.toBeNull()
})

test('a record address whose ID isn’t one says there’s no record there', async () => {
  const notAUuid = {
    status: 422,
    body: { detail: [{ type: 'uuid_parsing', loc: ['path', 'event_id'], msg: 'Input should be a valid UUID', input: 'not-a-uuid' }] },
  }
  publicApi({ 'GET /public/events/not-a-uuid': notAUuid, 'GET /public/events/not-a-uuid/version': notAUuid })
  await open('/v/not-a-uuid')
  expect(await screen.findByRole('heading', { name: 'No record at this address', level: 1 })).toBeDefined()
  expect(screen.queryByText(/valid UUID/)).toBeNull()
})

test('the top bar links to how it works, and the ticket check comes right under the title', async () => {
  const calls = publicApi()
  await open()
  const title = await screen.findByRole('heading', { name: 'Spring Fair Raffle 2027', level: 1 })
  expect(screen.getAllByRole('link', { name: /How this works/ }).map((link) => link.getAttribute('href'))).toContain('/how-it-works')
  const ticket = screen.getByRole('form', { name: 'Check your ticket' })
  await screen.findByText('batch set aside')
  // Before the numbers, the callout, the check and the rounds.
  const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
  expect(after(title, ticket)).toBe(true)
  expect(after(ticket, screen.getByText('batches drawn'))).toBe(true)
  expect(after(ticket, screen.getByText('Who decides disqualifications'))).toBe(true)
  // No example, and no list, until the person shows intent.
  const field = within(ticket).getByLabelText('Your ticket ID')
  expect(within(ticket).getByText('Type the ID on your ticket. Capitals, spaces and leading zeros don’t matter.')).toBeDefined()
  expect(field.getAttribute('placeholder')).toBe('Ticket ID') // fits a phone's field
  expect(calls.some((c) => c.path.endsWith('/entries'))).toBe(false)
  // Focus starts the load; the example is then the first ID on the list, never a winner.
  await act(async () => fireEvent.focus(field))
  await within(ticket).findByText(/like GB-0001\./)
  expect(field.getAttribute('placeholder')).toBe('GB-0001')
  fireEvent.change(field, { target: { value: 'gb-412' } })
  await act(async () => fireEvent.click(within(ticket).getByRole('button', { name: 'Check' })))
  const answer = await within(ticket).findByText('GB-0412 is in the list. It won in Round 2 · Door prizes, Batch 1.')
  expect(answer.closest('.audit-answer')?.querySelector('.winner-ball--landed')).not.toBeNull()
  expect(answer.closest('.audit-answer')?.querySelector('.audit-answer__headline')?.textContent).toBe('GB-0412 won')
  expect(within(ticket).getByRole('link', { name: 'See the batch' }).getAttribute('href')).toBe('#batch-1')
  fireEvent.change(field, { target: { value: '999' } })
  await act(async () => fireEvent.click(within(ticket).getByRole('button', { name: 'Check' })))
  expect(await within(ticket).findByText('GB-0999 is in the list. It hasn’t been drawn.')).toBeDefined()
})

test.each([
  ['the record', {}, 'Spring Fair Raffle 2027'],
  ['a wrong link', NO_SUCH_RECORD, 'No record at this address'],
])('%s sits on the public pages’ column, between its own top bar and the public footer', async (_, replies, heading) => {
  publicApi(replies)
  await open()
  await screen.findByRole('heading', { name: heading, level: 1 })
  expect(screen.getByRole('main').classList).toContain('public-inner')
  expect(screen.getByRole('banner').querySelector('.audit-top__inner')?.classList).toContain('public-inner')
  const footer = within(screen.getByRole('contentinfo'))
  expect(footer.getByRole('link', { name: 'Terms' })).toBeDefined()
  expect(footer.getByRole('link', { name: 'Privacy' })).toBeDefined()
  expect(footer.getByRole('link', { name: 'Contact' }).getAttribute('href')).toMatch(/^mailto:/)
})

test('the ticket field starts loading the list on focus, not on pointer-enter, and Check joins the same load', async () => {
  const calls = publicApi()
  await open()
  const ticket = await screen.findByRole('form', { name: 'Check your ticket' })
  const field = within(ticket).getByLabelText('Your ticket ID')
  await act(async () => fireEvent.pointerEnter(field))
  expect(calls.some((c) => c.path.endsWith('/entries'))).toBe(false)
  await act(async () => fireEvent.focus(field))
  await within(ticket).findByText(/like GB-0001\./)
  await act(async () => fireEvent.focus(field))
  fireEvent.change(field, { target: { value: '412' } })
  await act(async () => fireEvent.click(within(ticket).getByRole('button', { name: 'Check' })))
  await within(ticket).findByText(/GB-0412 is in the list/)
  expect(calls.filter((c) => c.path.endsWith('/entries'))).toHaveLength(1)
})

test('after a failed load, focus does not ask again: only pressing Check retries', async () => {
  let answers = 0
  const calls = publicApi({
    'GET /public/events/e1/entries': () =>
      answers++ === 0
        ? { status: 503, body: { error: { code: 'unavailable', message: 'Down' } } }
        : ok(ids(1, 412).map((id) => ({ id, privateHash: 'aa', leafHash: 'bb' }))),
  })
  await open()
  const ticket = await screen.findByRole('form', { name: 'Check your ticket' })
  const field = within(ticket).getByLabelText('Your ticket ID')
  await act(async () => fireEvent.focus(field))
  await act(async () => {})
  await act(async () => fireEvent.focus(field))
  await act(async () => fireEvent.focus(field))
  expect(calls.filter((c) => c.path.endsWith('/entries'))).toHaveLength(1)
  fireEvent.change(field, { target: { value: '412' } })
  await act(async () => fireEvent.click(within(ticket).getByRole('button', { name: 'Check' })))
  await within(ticket).findByText(/GB-0412 is in the list/)
  expect(calls.filter((c) => c.path.endsWith('/entries'))).toHaveLength(2)
})

test('the first Check keeps its focus while the list loads, and the answer is still announced', async () => {
  publicApi()
  // Hold the entry list until the test lets it through.
  const reply = globalThis.fetch
  let release = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/entries')) await gate
    return reply(url, init)
  })
  await open()
  const ticket = await screen.findByRole('form', { name: 'Check your ticket' })
  fireEvent.change(within(ticket).getByLabelText('Your ticket ID'), { target: { value: 'gb-412' } })
  const button = within(ticket).getByRole('button', { name: 'Check' })
  button.focus()
  await act(async () => fireEvent.click(button))
  // Still loading: the button stays enabled, so focus doesn't fall to the page.
  expect(button.hasAttribute('disabled')).toBe(false)
  expect(document.activeElement).toBe(button)
  // A second press while it loads waits for the same load.
  await act(async () => fireEvent.click(button))
  await act(async () => release())
  const status = within(ticket).getByRole('status')
  await waitFor(() => expect(status.textContent).toContain('GB-0412 is in the list.'))
  expect(document.activeElement).toBe(button)
})

test('a batch waiting for its number is shown in place, with the bowl, its caption and a big countdown', async () => {
  // A drand round about 8 seconds from now.
  const soon = Math.floor((Date.now() + 8000 - roundTime(1)) / 3000) + 1
  const waiting = result(16, { round: 2, batch: 2, status: 'COMMITTED', beacon: null, winners: [], commitment: { beaconRound: soon, batchSize: 3, poolSize: 1280 } })
  publicApi({ 'GET /public/events/e1/results/16': ok(waiting) })
  await open()
  const round2 = await screen.findByRole('region', { name: 'Round 2 · Door prizes' })
  const live = batchesOf(round2)[2]
  expect(live.classList).toContain('audit-batch--live')
  expect(live.querySelector('.bowl--panel')).not.toBeNull()
  expect(within(live).getByText(`The bowl only shows the winners. They come from public random number #${soon.toLocaleString('en-US')}.`)).toBeDefined()
  expect(within(live).getByText(/^0:0\d$/).classList).toContain('countdown--panel')
  expect(within(live).getByText(`Locked in · waiting for public random number #${soon.toLocaleString('en-US')}`)).toBeDefined()
  // Shown once, in place: the link under the title goes to its row, and there's no second card.
  const jump = screen.getByRole('link', { name: 'Live · Round 2 · Batch 2 is locked in' })
  expect(jump.getAttribute('href')).toBe(`#${within(live).getByRole('heading', { level: 3 }).id}`)
  expect(document.querySelectorAll('.audit-live')).toHaveLength(1)
})


test('when its number arrives, the waiting batch is drawn in place: its winners land in its row', async () => {
  const soon = Math.floor((Date.now() + 4000 - roundTime(1)) / 3000) + 1
  const commitment = { beaconRound: soon, batchSize: 3, poolSize: 1280 }
  const waiting = result(16, { round: 2, batch: 2, status: 'COMMITTED', beacon: null, winners: [], commitment })
  const drawn = result(17, { round: 2, batch: 2, commitment, beacon: { round: soon, randomness: 'cd' }, winners: ids(5, 6, 7) })
  let version = 16
  publicApi({
    'GET /public/events/e1/version': () => ok({ version, index: `/public/events/e1/versions/${version}` }),
    'GET /public/events/e1/results/16': ok(waiting),
    'GET /public/events/e1/versions/17': ok({
      ...INDEX,
      version: 17,
      batches: [...INDEX.batches.slice(0, 3), { round: 2, batch: 2, status: 'REVEALED', result: '/public/events/e1/results/17' }],
    }),
    'GET /public/events/e1/results/17': ok(drawn),
  })
  await open()
  const round2 = await screen.findByRole('region', { name: 'Round 2 · Door prizes' })
  expect(batchesOf(round2)[2].classList).toContain('audit-batch--live')
  version = 17
  const row = () => batchesOf(screen.getByRole('region', { name: 'Round 2 · Door prizes' }))[2]
  await screen.findByText(`Public random number (drand round #${soon.toLocaleString('en-US')}) is in`, {}, { timeout: 8000 })
  expect(row().classList).toContain('audit-batch--live') // still in place, not a second card
  // Until every winner has landed, the badge says it's still being drawn, as the heading does.
  expect(within(row()).getByText('Round 2 · Batch 2 · drawing')).toBeDefined()
  expect(within(row()).getByText('Locked in · drawing', { selector: '.badge' })).toBeDefined()
  expect(within(row()).queryByText('Drawn')).toBeNull()
  // The round's pips count it as locked in too, not drawn, until the last ball lands.
  const pips = () => screen.getByRole('region', { name: 'Round 2 · Door prizes' }).querySelector('.pips__label')?.textContent
  expect(pips()).toBe('1 batch drawn · 1 set aside · 1 locked in')
  expect(screen.getByRole('region', { name: 'Round 2 · Door prizes' }).querySelectorAll('.pip--locked')).toHaveLength(1)
  await within(row()).findByText('GB-0005, GB-0006, GB-0007 won, in locked-in order.', {}, { timeout: 8000 })
  expect(row().querySelectorAll('.winner-ball--landed')).toHaveLength(3)
  expect(within(row()).getByText('Drawn')).toBeDefined()
  expect(pips()).toBe('2 batches drawn · 1 set aside')
}, 20_000)
