import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { API_URL, type RoundState } from '../api'
import { BowlAnimator } from '../components/bowl/animator'
import { routerAt } from '../test/router'
import { fakeApi, ok, type Reply } from '../test/fakeApi'
import { channelName, type PresenterMessage } from './channel'
import { roundTime } from '../public/drand'
import type { PublicIndex, PublicResult, PublicRound } from '../public/publicApi'
import { actionLabel, confirmOf, nextAction } from './nextAction'
import { initialShow, type ShowState, showReducer } from './show'
import { viewOf } from './view'

const ids = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `GB-${String(from + i).padStart(4, '0')}`)

const COMMITMENT_HASH = '9f3a71c0'.padEnd(60, '0') + 'c21e'

const result = (seq: number, overrides: Partial<PublicResult> = {}): PublicResult => ({
  seq,
  round: 1,
  batch: 1,
  status: 'REVEALED',
  commitment: { beaconRound: 12483281, batchSize: 3 },
  commitmentHash: COMMITMENT_HASH,
  beacon: { round: 12483281, randomness: 'ab' },
  winners: ids(3),
  replacements: [],
  voidReason: null,
  ...overrides,
})

const index = (version: number, results: PublicResult[], rounds: PublicRound[] = [{ round: 1, prize: 'Door prizes', winners: 3, batchSize: 3, priorWinners: 'EXCLUDE', liveView: true }]): PublicIndex => ({
  version,
  rounds,
  batches: results.map((r) => ({ round: r.round, batch: r.batch, status: r.status, result: `/public/events/e1/results/${r.seq}` })),
})

/** Index entries; each status (or ``redraw`` tag) gets its own result path, as a new record would. */
const batches = (...list: ([number, number, PublicResult['status']] | [number, number, PublicResult['status'], string])[]) =>
  list.map(([round, batch, status, tag = '']) => ({ round, batch, status, result: `/${round}/${batch}/${status}${tag}` }))

type Key = ShowState['current']
const next = (state: ShowState, screens = 1, key: Key = state.current) => showReducer(state, { type: 'next', key, screens })
const back = (state: ShowState, screens = 1, key: Key = state.current) => showReducer(state, { type: 'previous', key, screens })
const feed = (state: ShowState, ...list: Parameters<typeof batches>) => showReducer(state, { type: 'index', batches: batches(...list) })

describe('what goes on screen', () => {
  test('when the window opens, the newest batch is up', () => {
    const state = feed(initialShow, [1, 1, 'REVEALED'], [1, 2, 'REVEALED'])
    expect(state.current).toBe('1/2')
    expect(state.queue).toEqual([])
  })

  test('a batch locked in takes over at once; once revealed, Next steps through it, then back to between draws', () => {
    let state: ShowState = feed(initialShow)
    expect(state.current).toBeNull()
    state = feed(state, [1, 1, 'COMMITTED'])
    expect(state.current).toBe('1/1')
    expect(next(state)).toBe(state) // Next does nothing on a countdown
    state = feed(state, [1, 1, 'REVEALED'])
    expect(state).toMatchObject({ current: '1/1', step: 0 })
    state = next(state, 2)
    expect(state.step).toBe(1)
    state = back(state, 2)
    expect(state.step).toBe(0)
    state = next(next(state, 2), 2)
    expect(state.current).toBeNull()
  })

  test('a press meant for a batch that has already left the screen is dropped', () => {
    let state = feed(initialShow, [1, 1, 'COMMITTED'])
    state = feed(state, [1, 1, 'COMMITTED'], [1, 2, 'COMMITTED'])
    state = feed(state, [1, 1, 'REVEALED'], [1, 2, 'REVEALED'])
    expect(state).toMatchObject({ current: '1/1', queue: ['1/2'] })
    state = next(state, 1, '1/1')
    expect(state.current).toBe('1/2')
    expect(next(state, 1, '1/1')).toBe(state) // the second of a quick double press
  })

  test('batches revealed together (live view off) go up in order', () => {
    let state = feed(initialShow, [1, 1, 'COMMITTED'])
    state = feed(state, [1, 1, 'COMMITTED'], [1, 2, 'COMMITTED'])
    expect(state.current).toBe('1/2')
    state = feed(state, [1, 1, 'REVEALED'], [1, 2, 'REVEALED'])
    expect(state).toMatchObject({ current: '1/1', queue: ['1/2'] })
    state = next(state)
    expect(state).toMatchObject({ current: '1/2', queue: [] })
  })

  test('batches waiting their turn survive the next lock-in, and come before it', () => {
    let state = feed(initialShow, [1, 1, 'COMMITTED'])
    state = feed(state, [1, 1, 'COMMITTED'], [1, 2, 'COMMITTED'])
    state = feed(state, [1, 1, 'REVEALED'], [1, 2, 'REVEALED'])
    state = feed(state, [1, 1, 'REVEALED'], [1, 2, 'REVEALED'], [2, 1, 'COMMITTED'])
    expect(state).toMatchObject({ current: '2/1', queue: ['1/2'] })
    state = feed(state, [1, 1, 'REVEALED'], [1, 2, 'REVEALED'], [2, 1, 'REVEALED'])
    expect(state).toMatchObject({ current: '1/2', queue: ['2/1'] })
  })

  test('catching up after a lost connection: what was revealed meanwhile waits behind the new countdown', () => {
    let state = feed(initialShow, [1, 1, 'COMMITTED'])
    state = feed(state, [1, 1, 'REVEALED'], [1, 2, 'COMMITTED'])
    expect(state).toMatchObject({ current: '1/2', queue: ['1/1'] })
  })

  test('a batch revealed while another is up waits its turn', () => {
    let state = feed(initialShow, [1, 1, 'REVEALED'])
    state = feed(state, [1, 1, 'REVEALED'], [1, 2, 'REVEALED'])
    expect(state).toMatchObject({ current: '1/1', queue: ['1/2'] })
  })

  test('a redraw in the batch on screen updates it where it stands; one in a batch gone by brings it back', () => {
    let state = feed(initialShow, [1, 1, 'REVEALED'])
    state = next(state, 3)
    state = feed(state, [1, 1, 'REVEALED', 'redraw'])
    expect(state).toMatchObject({ current: '1/1', step: 1, queue: [] })
    state = next(next(state, 3), 3)
    expect(state.current).toBeNull()
    state = feed(state, [1, 1, 'REVEALED', 'redraw 2'])
    expect(state).toMatchObject({ current: '1/1', step: 0 })
  })

  test('a void shows at once, and the batch locked in again replaces it', () => {
    let state = feed(initialShow, [1, 1, 'COMMITTED'])
    state = feed(state, [1, 1, 'VOIDED'])
    expect(state.current).toBe('1/1')
    expect(state.known?.['1/1']).toBe('VOIDED')
    state = feed(state, [1, 1, 'VOIDED'], [1, 1, 'COMMITTED'])
    expect(state.known?.['1/1']).toBe('COMMITTED')
  })

  test('the words: round, batch, labels and proof; 10 per screen in whole-batch mode', () => {
    const big = result(9, { winners: ids(24), commitment: { beaconRound: 12483281, batchSize: 24 } })
    const idx = index(9, [big], [{ round: 1, prize: 'Raffle prizes', winners: 24, batchSize: 24, priorWinners: 'EXCLUDE', liveView: true }])
    const results = { [idx.batches[0].result]: big }
    const show: ShowState = { current: '1/1', queue: [], step: 2, known: { '1/1': 'REVEALED' }, results: {} }
    const batchMode = viewOf({ index: idx, results, show, modeOf: () => 'batch', labels: { 'GB-0021': 'Santos family' } })
    expect(batchMode.screens).toBe(3)
    expect(batchMode.showing).toEqual({ round: 1, batch: 1, shown: 24, total: 24 })
    expect(batchMode.view).toMatchObject({
      kind: 'winners',
      eyebrow: 'Round 1 · Raffle prizes · Batch 1 · Winners 21–24 of 24',
      winners: [{ id: 'GB-0021', label: 'Santos family' }, { id: 'GB-0022' }, { id: 'GB-0023' }, { id: 'GB-0024' }],
      layout: 'grid',
      commitment: COMMITMENT_HASH,
      drand: 12483281,
      from: 20,
      lifted: ids(24),
      later: 0,
    })
    const oneMode = viewOf({ index: idx, results, show, modeOf: () => 'one', labels: {} })
    expect(oneMode.screens).toBe(24)
    expect(oneMode.view).toMatchObject({
      eyebrow: 'Round 1 · Raffle prizes · Batch 1 · Winner 3 of 24',
      winners: [{ id: 'GB-0003' }],
      layout: 'one',
      later: 0,
    })
  })

  test('a redraw line shows only on the screen that holds the replacement', () => {
    // GB-0079 replaced GB-0012, winner 2 of 12: it's on screen 1, not screen 2.
    const winners = ids(12)
    winners[1] = 'GB-0079'
    const redrawn = result(9, { winners, replacements: [{ entryId: 'GB-0012', replacedBy: 'GB-0079', reason: 'no-show' }] })
    const idx = index(9, [redrawn], [{ round: 1, prize: '', winners: 12, batchSize: 12, priorWinners: 'EXCLUDE', liveView: true }])
    const results = { [idx.batches[0].result]: redrawn }
    const on = (step: number, mode: 'batch' | 'one' = 'batch') =>
      viewOf({ index: idx, results, show: { current: '1/1', queue: [], step, known: { '1/1': 'REVEALED' }, results: {} }, modeOf: () => mode, labels: {} }).view
    expect(on(0)).toMatchObject({ kind: 'winners', redraw: 'GB-0079 replaces GB-0012' })
    expect(on(1)).toMatchObject({ kind: 'winners', redraw: null })
    expect(on(1, 'one')).toMatchObject({ redraw: 'GB-0079 replaces GB-0012' })
    expect(on(2, 'one')).toMatchObject({ redraw: null })
    // The replacement's tile is marked; no other winner's is.
    const tiles = on(0)
    if (tiles.kind !== 'winners') throw new Error('expected winners')
    expect(tiles.winners.filter((w) => w.redraw).map((w) => w.id)).toEqual(['GB-0079'])
  })

  test('a round with live view off is held after its random number is due', () => {
    const committed = result(4, { status: 'COMMITTED', beacon: null, winners: [] })
    const idx = index(4, [committed], [{ round: 1, prize: '', winners: 3, batchSize: 3, priorWinners: 'EXCLUDE', liveView: false }])
    const shown = viewOf({
      index: idx,
      results: { [idx.batches[0].result]: committed },
      show: { current: '1/1', queue: [], step: 0, known: { '1/1': 'COMMITTED' }, results: {} },
      modeOf: () => 'batch',
      labels: {},
    })
    expect(shown.view).toMatchObject({ kind: 'countdown', eyebrow: 'Round 1 · Batch 1 of 1', held: true, revealAt: roundTime(12483281) })
  })
})

// --- the page ----------------------------------------------------------------------------

const ROUND: RoundState = {
  number: 1,
  prize: 'Door prizes',
  winners: 3,
  batch_size: 3,
  alternates: 3,
  prior_winners: 'EXCLUDE',
  live_view: true,
  reveal_mode: 'batch',
  drawn: 3,
  eligible: 9,
  batches: [],
}

type Public = { version: number; index: PublicIndex; results: PublicResult[] } | 'down'

const EVENT = { id: 'e1', name: 'Spring Fair Raffle 2027', role: 'owner', entry_count: 12, frozen_at: '2027-04-01T10:00:00Z' }

/** The public views, from a state the test changes, for someone signed in on the event. The
 * operator's own reads default to the event and ``ROUND`` (no batches, so no labels). */
function publicApi(state: () => Public, more: Record<string, Reply | (() => Reply)> = {}) {
  return fakeApi({
    'GET /health': ok({ status: 'ok' }),
    'GET /me': ok({ id: 'a1', email: 'jo@example.com' }),
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/rounds/1': ok(ROUND),
    'GET /events/e1/draw-check': ok({ beacon_reachable: true, latest_round: 1, latest_at: new Date().toISOString() }),
    'GET /public/events/e1/version': () => {
      const now = state()
      return now === 'down' ? { status: 502 } : ok({ version: now.version, index: `/public/events/e1/versions/${now.version}` })
    },
    ...Object.fromEntries(
      Array.from({ length: 20 }, (_, v) => [
        `GET /public/events/e1/versions/${v}`,
        () => {
          const now = state()
          return now !== 'down' && now.version === v ? ok(now.index) : { status: 404 }
        },
      ]),
    ),
    ...Object.fromEntries(
      Array.from({ length: 20 }, (_, seq) => [
        `GET /public/events/e1/results/${seq}`,
        () => {
          const now = state()
          const found = now === 'down' ? undefined : now.results.find((r) => r.seq === seq)
          return found ? ok(found) : { status: 404 }
        },
      ]),
    ),
    ...more,
  })
}

async function open() {
  const router = await routerAt('/events/e1/present')
  render(<RouterProvider router={router} />)
  return router
}

const key = (k: string) => act(async () => fireEvent.keyDown(window, { key: k }))

/** The public record's QR code, on the stage in every state. */
const QR = 'QR code for this draw’s public record'
/** A countdown's clock: "0:04", or minutes for a round far ahead. */
const CLOCK = /^\d+:\d\d$/
const caption = () => document.querySelector('.present__caption')?.textContent

let listener: BroadcastChannel
let heard: PresenterMessage[]

beforeEach(() => {
  vi.unstubAllGlobals()
  sessionStorage.clear() // the reveal modes the console sent
  heard = []
  listener = new BroadcastChannel(channelName('e1'))
  listener.onmessage = ({ data }: MessageEvent<PresenterMessage>) => heard.push(data)
})

afterEach(() => {
  cleanup()
  listener.close()
})

const twelve = result(3, { winners: ids(12), commitment: { beaconRound: 12483281, batchSize: 12 } })
const TWELVE = { version: 3, index: index(3, [twelve], [{ round: 1, prize: 'Door prizes', winners: 12, batchSize: 12, priorWinners: 'EXCLUDE', liveView: true }]), results: [twelve] }

test('IDs stand in for names when there are none; 10 per screen, Next by keyboard, then the thank-you screen', async () => {
  publicApi(() => TWELVE, { 'GET /events/e1/rounds/1': ok({ ...ROUND, winners: 12, batch_size: 12, drawn: 12 }) })
  await open()
  await screen.findByText('Round 1 · Door prizes · Batch 1 · Winners 1–10 of 12')
  expect(screen.getByText('GB-0010')).toBeDefined()
  expect(screen.queryByText('GB-0011')).toBeNull()
  // The tiles wait for the bowl to lift each winner into them.
  expect(screen.getByText('GB-0010').closest('.projector-tile--waiting')).not.toBeNull()
  expect(screen.getByText('Locked in 9f3a…c21e')).toBeDefined()
  // The caption names the random number, so the heading over the tiles doesn't repeat it.
  expect(document.querySelector('.present-batchhead')?.textContent).not.toMatch(/Public random number ·/)
  expect(caption()).toContain('#12,483,281')
  expect(screen.getByText('Locked in before the public random number existed')).toBeDefined()
  expect(screen.getByRole('status').textContent).toBe('Live')
  // The keyboard hint keeps off the winners' tiles: along the foot, in the bar's place. Opened on
  // an event already drawing, the operator has seen it before: it never shows.
  expect(document.querySelector('.present-hint')?.classList.contains('present-hint--foot')).toBe(true)
  expect(document.querySelector('.present-hint')?.classList.contains('present-hint--off')).toBe(true)

  await key('ArrowRight')
  expect(screen.getByText('Round 1 · Door prizes · Batch 1 · Winners 11–12 of 12')).toBeDefined()
  expect(screen.getByText('GB-0012')).toBeDefined()
  await key('ArrowLeft')
  expect(screen.getByText('GB-0001')).toBeDefined()
  await key(' ')
  await key('PageDown')
  expect(screen.getByRole('heading', { name: 'That’s the draw.' })).toBeDefined()
  expect(screen.getByText('12 winners in 1 round. Thank you for coming.')).toBeDefined()
  // The moment people want to check: the QR code, the address once, and no Live badge.
  expect(screen.getByRole('img', { name: QR })).toBeDefined()
  expect(screen.getAllByText(`${window.location.host}/v/e1`)).toHaveLength(1)
  expect(screen.queryByText('Live')).toBeNull()
})

test('before a round starts: what’s next, and the QR code for the public record', async () => {
  const empty = { version: 1, index: index(1, []), results: [] }
  publicApi(() => empty, { 'GET /events/e1/rounds/1': ok({ ...ROUND, drawn: 0 }) })
  await open()
  await screen.findByRole('heading', { name: 'Starts in a moment' })
  expect(screen.getByText('Round 1 · Door prizes')).toBeDefined()
  expect(screen.getByText('Next: Batch 1 · 3 winners · not locked in yet')).toBeDefined()
  await screen.findByText('9 in the bowl') // the round's eligible entries, from the operator's rounds
  expect(screen.getByRole('img', { name: QR })).toBeDefined()
  expect(screen.getByText(`${window.location.host}/v/e1`)).toBeDefined()
  // No tiles: the keyboard hint stands on the right, above the QR card; nothing drawn yet, so it shows.
  expect(document.querySelector('.present-hint')?.classList.contains('present-hint--foot')).toBe(false)
  expect(document.querySelector('.present-hint')?.classList.contains('present-hint--off')).toBe(false)
  // Nothing names the random number before lock-in.
  expect(caption()).toBe('The bowl only shows the winners. They come from a public random number drawn after lock-in.')
  expect(document.body.textContent).not.toMatch(/#\d/)
  await act(async () => fireEvent.mouseMove(window))
  expect(within(screen.getByRole('toolbar')).getByText('Before round 1')).toBeDefined()
  expect(screen.getByRole('button', { name: 'Start round 1 · Door prizes' })).toBeDefined()
})

test('the tab is titled as the event’s projector', async () => {
  const empty = { version: 1, index: index(1, []), results: [] }
  publicApi(() => empty, { 'GET /events/e1/rounds/1': ok({ ...ROUND, drawn: 0 }) })
  await open()
  await screen.findByRole('heading', { name: 'Starts in a moment' })
  await vi.waitFor(() => expect(document.title).toBe('Projector · Spring Fair Raffle 2027 · Glassbowl'))
})

test('signed out, the presenter sends you to sign in', async () => {
  publicApi(() => TWELVE, { 'GET /me': { status: 401, body: { error: { code: 'unauthenticated', message: 'Sign in' } } } })
  const router = await open()
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'))
})

/** The presenter's refusal, said on the dark stage with no event, Live badge or QR code. */
async function expectUnavailableOnStage() {
  const heading = await screen.findByRole('heading', { level: 1, name: 'This event isn’t available.' })
  const stage = heading.closest('.present')
  expect(stage?.classList.contains('projector')).toBe(true)
  expect(stage?.classList.contains('projector--light')).toBe(false)
  expect(screen.getByRole('link', { name: 'Go to your events' })).toBeDefined()
  expect(screen.queryByRole('img', { name: QR })).toBeNull()
  expect(screen.queryByText('Live')).toBeNull()
  expect(screen.getByText('Presenter', { selector: '.present-eyebrow' })).toBeDefined()
  expect(document.title).toBe('Not available · Glassbowl')
  expect(screen.queryByText('Error 404')).toBeNull()
}

test.each([
  [404, 'not_found'],
  [403, 'forbidden'],
])('an event this account can’t open (%i) shows as unavailable, on the stage', async (status, code) => {
  publicApi(() => TWELVE, { 'GET /events/e1': { status, body: { error: { code, message: 'no' } } } })
  await open()
  await expectUnavailableOnStage()
})

test('on a phone held upright, an event that won’t open is said in a readable column, not the scaled stage', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('portrait'),
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  publicApi(() => TWELVE, { 'GET /events/e1': { status: 404, body: { error: { code: 'not_found', message: 'no' } } } })
  await open()
  const heading = await screen.findByRole('heading', { level: 1, name: 'This event isn’t available.' })
  expect(heading.closest('main')?.classList.contains('present-column')).toBe(true)
  expect(document.querySelector('.present')).toBeNull()
  expect(screen.getByRole('link', { name: 'Go to your events' })).toBeDefined()
})

test('a presenter address whose ID isn’t one shows as unavailable, never the validation message', async () => {
  publicApi(() => TWELVE, {
    'GET /events/not-a-uuid': {
      status: 422,
      body: { detail: [{ type: 'uuid_parsing', loc: ['path', 'event_id'], msg: 'Input should be a valid UUID', input: 'not-a-uuid' }] },
    },
  })
  render(<RouterProvider router={await routerAt('/events/not-a-uuid/present')} />)
  await expectUnavailableOnStage()
  expect(screen.queryByText(/valid UUID/)).toBeNull()
})

test('signed in: the event name and display labels, and the console can switch the mode and press Next', async () => {
  const winners = ids(12).map((id, i) => ({ id, label: i === 0 ? 'Santos family' : id }))
  publicApi(() => TWELVE, {
    'GET /events/e1/rounds/1': ok({
      ...ROUND,
      winners: 12,
      batch_size: 12,
      batches: [{ round: 1, batch: 1, status: 'REVEALED', batch_size: 12, beacon_round: 12483281, reveal_at: '', commitment_hash: '', winners, replacements: [], void_reason: null }],
    }),
  })
  await open()
  await screen.findByText('Spring Fair Raffle 2027')
  await screen.findByText('Santos family')
  expect(screen.getByText('GB-0001', { selector: '.projector-tile__id' })).toBeDefined() // the ID under the name
  expect(screen.getAllByText('GB-0002')).toHaveLength(1) // a label that's just the ID isn't repeated

  // The window told the console it opened, and answers when asked.
  await vi.waitFor(() => expect(heard).toContainEqual({ type: 'status', online: true, showing: { round: 1, batch: 1, shown: 10, total: 12 }, more: true, past: [] }))
  heard = []
  listener.postMessage({ type: 'ping' } satisfies PresenterMessage)
  await vi.waitFor(() => expect(heard.some((m) => m.type === 'status')).toBe(true))

  listener.postMessage({ type: 'reveal-modes', modes: { 1: 'one' } } satisfies PresenterMessage)
  await screen.findByText('Round 1 · Door prizes · Batch 1 · Winner 1 of 12')
  listener.postMessage({ type: 'next' } satisfies PresenterMessage)
  await screen.findByText('Round 1 · Door prizes · Batch 1 · Winner 2 of 12')
  await vi.waitFor(() => expect(heard).toContainEqual({ type: 'status', online: true, showing: { round: 1, batch: 1, shown: 2, total: 12 }, more: true, past: [] }))

  // A console that reloads sends what it has (nothing picked): back to the round's saved mode,
  // on the screen the step falls on.
  listener.postMessage({ type: 'reveal-modes', modes: {} } satisfies PresenterMessage)
  await screen.findByText('Round 1 · Door prizes · Batch 1 · Winners 11–12 of 12')
})

test('the projector is dark until the console picks light, and keeps the pick when reopened', async () => {
  localStorage.clear()
  publicApi(() => TWELVE)
  await open()
  await screen.findByText('GB-0001')
  const stage = () => document.querySelector('.present.projector')
  expect(stage()?.classList.contains('projector--light')).toBe(false)

  listener.postMessage({ type: 'projector-theme', theme: 'light' } satisfies PresenterMessage)
  await vi.waitFor(() => expect(stage()?.classList.contains('projector--light')).toBe(true))
  // The console saves the pick (savedProjectorTheme); a window opened later starts with it.
  localStorage.setItem('glassbowl-projector-theme-e1', 'light')
  cleanup()
  await open()
  await screen.findByText('GB-0001')
  expect(stage()?.classList.contains('projector--light')).toBe(true)
  localStorage.clear()
})

test('a redraw says who replaced whom', async () => {
  const redrawn = result(6, { winners: ['GB-0001', 'GB-0009', 'GB-0003'], replacements: [{ entryId: 'GB-0002', replacedBy: 'GB-0009', reason: 'no-show' }] })
  publicApi(() => ({ version: 6, index: index(6, [redrawn]), results: [redrawn] }))
  await open()
  await screen.findByText('Round 1 · Door prizes · Batch 1 of 1 · 3 winners')
  // The redraw has its own line under the heading, which stays as it was.
  expect(screen.getByText('GB-0009 replaces GB-0002').classList.contains('present-batchhead__redraw')).toBe(true)
  // The replacement's tile carries a small Redraw tag; the others don't.
  const tags = [...document.querySelectorAll('.projector-tile__tag')]
  expect(tags.map((tag) => tag.closest('.projector-tile')?.querySelector('.projector-tile__name')?.textContent)).toEqual(['GB-0009'])
  expect(tags[0].textContent).toBe('Redraw')
})

test('the console’s nudge makes the window look at once, even when it has gone quiet', async () => {
  const calls = publicApi(() => TWELVE)
  await open()
  await screen.findByText('GB-0001')
  const asked = () => calls.filter((c) => c.path === '/public/events/e1/version').length
  const before = asked()
  listener.postMessage({ type: 'nudge' } satisfies PresenterMessage)
  await vi.waitFor(() => expect(asked()).toBeGreaterThan(before), { timeout: 1000 })
})

test('after a nudge, a version the server still holds from before is asked again soon, not a poll later', async () => {
  const first = result(1, { status: 'COMMITTED', beacon: null, winners: [], commitment: { beaconRound: 99999999, batchSize: 3 } })
  const revealed = result(2)
  let state = { version: 1, index: index(1, [first]), results: [first] }
  // The server's in-memory version lags the draw by up to a second: the first answers are stale.
  let stale = 0
  const calls = publicApi(() => state, {
    'GET /public/events/e1/version': () =>
      stale-- > 0 ? { status: 304 } : ok({ version: state.version, index: `/public/events/e1/versions/${state.version}` }),
  })
  await open()
  await screen.findByText(CLOCK)
  await new Promise((resolve) => setTimeout(resolve, 100)) // the countdown's own first polls are done
  const asked = () => calls.filter((c) => c.path === '/public/events/e1/version').length
  const before = asked()
  state = { version: 2, index: index(2, [revealed]), results: [revealed] }
  stale = 2
  listener.postMessage({ type: 'nudge' } satisfies PresenterMessage)
  // Well inside the 1.5 s poll: the stale answers are followed up at once.
  await screen.findByText('GB-0002', undefined, { timeout: 1200 })
  expect(asked() - before).toBeGreaterThanOrEqual(3)
})

test('during a countdown the console is told nothing is on screen to step through', async () => {
  const counting = result(7, { status: 'COMMITTED', beacon: null, winners: [], commitment: { beaconRound: 99999999, batchSize: 3 } })
  publicApi(() => ({ version: 7, index: index(7, [counting]), results: [counting] }))
  await open()
  await screen.findByText(CLOCK)
  expect(screen.getByRole('img', { name: QR })).toBeDefined()
  await vi.waitFor(() => expect(heard).toContainEqual({ type: 'status', online: true, showing: null, more: false, past: [] }))
  // Nothing to press during a countdown: the bar stays away.
  await act(async () => fireEvent.mouseMove(window))
  expect(screen.getByRole('toolbar', { hidden: true }).classList.contains('present-bar--off')).toBe(true)
})

test('a lost connection says so, keeps trying, and catches up with what happened meanwhile', { timeout: 20000 }, async () => {
  const first = result(1, { status: 'COMMITTED', beacon: null, winners: [], commitment: { beaconRound: 99999999, batchSize: 3 } })
  let state: Public = { version: 1, index: index(1, [first]), results: [first] }
  publicApi(() => state)
  await open()
  await screen.findByText('Locked in · waiting for public random number #99,999,999')
  expect(screen.getByText(CLOCK)).toBeDefined()
  expect(screen.getByText('Locked in 9f3a…c21e')).toBeDefined()
  expect(caption()).toBe('The bowl only shows the winners. They come from public random number #99,999,999.')
  expect(screen.getByRole('img', { name: QR })).toBeDefined()

  state = 'down'
  await screen.findByText('Reconnecting…', undefined, { timeout: 4000 })
  await vi.waitFor(() => expect(heard).toContainEqual(expect.objectContaining({ type: 'status', online: false })))

  const revealed = result(2)
  state = { version: 2, index: index(2, [revealed]), results: [revealed] }
  await screen.findByText('GB-0002', undefined, { timeout: 8000 })
  expect(screen.getByRole('status').textContent).toBe('Live')
  expect(screen.getByText('Round 1 · Door prizes · Batch 1 of 1 · 3 winners')).toBeDefined()
})

test('a void says what happened and what comes next', async () => {
  const voided = result(5, { status: 'VOIDED', beacon: null, winners: [], voidReason: 'BeaconUnavailable' })
  publicApi(() => ({ version: 5, index: index(5, [voided]), results: [voided] }))
  await open()
  await screen.findByRole('heading', { name: 'Batch 1 set aside' })
  expect(screen.getByText('The random number didn’t arrive in time. We’ll lock in batch 1 again and draw in a moment.')).toBeDefined()
  expect(screen.getByText('Set aside, not deleted: it stays on the public record with its reason.')).toBeDefined()
  expect(within(screen.getByRole('toolbar', { hidden: true })).getByText('Round 1 · batch 1 set aside')).toBeDefined()
  expect(screen.getByRole('img', { name: QR })).toBeDefined()
  // A set-aside batch's number isn't the winners' source: the caption doesn't name it.
  expect(caption()).toBe('The bowl only shows the winners. They come from a public random number drawn after lock-in.')
})

test('a wrong link says so', async () => {
  publicApi(() => 'down', { 'GET /public/events/e1/version': { status: 404 } })
  await open()
  await screen.findByText(/doesn’t match an event/)
  expect(screen.queryByText('Scan to check this draw')).toBeNull()
})

test('the Free plan shows “Powered by Glassbowl”; a paid plan shows the organiser’s logo instead', async () => {
  const about = { name: 'Spring Fair', date: null, timeZone: null, organiser: null, entries: null }
  publicApi(() => TWELVE, { 'GET /public/events/e1': ok({ ...about, logo: null, badge: true }) })
  await open()
  await screen.findByText('Powered by Glassbowl')
  cleanup()

  publicApi(() => TWELVE, {
    'GET /public/events/e1': ok({ ...about, logo: '/public/events/e1/logo/ab12', badge: false }),
  })
  await open()
  await waitFor(() => expect(document.querySelector('img.present__logo')).not.toBeNull())
  expect(document.querySelector('img.present__logo')?.getAttribute('src')).toBe(`${API_URL}/public/events/e1/logo/ab12`)
  await screen.findByRole('img', { name: 'Spring Fair Raffle 2027 logo' })
  expect(screen.queryByText('Powered by Glassbowl')).toBeNull()
})

// --- drawing from the projector ------------------------------------------------------------

const firstOfTwo = result(8)
const FIRST_OF_TWO = {
  version: 8,
  index: index(8, [firstOfTwo], [{ round: 1, prize: 'Door prizes', winners: 6, batchSize: 3, priorWinners: 'EXCLUDE', liveView: true }]),
  results: [firstOfTwo],
}
const revealedBatch = (batch: number, winners: string[]) => ({
  round: 1,
  batch,
  status: 'REVEALED',
  batch_size: 3,
  beacon_round: 12483281,
  reveal_at: '',
  commitment_hash: '',
  winners: winners.map((id) => ({ id, label: id })),
  replacements: [],
  void_reason: null,
})

const posts = (calls: { method: string; path: string }[]) => calls.filter((c) => c.method === 'POST')

test('the bar offers the next batch once it’s all shown; only Draw now draws, naming the batch', async () => {
  const calls = publicApi(() => FIRST_OF_TWO, {
    'GET /events/e1/rounds/1': ok({ ...ROUND, winners: 6, drawn: 3, eligible: 9, batches: [revealedBatch(1, ids(3))] }),
    'POST /events/e1/rounds/1/batches': ok({ ...revealedBatch(2, []), status: 'COMMITTED' }),
  })
  await open()
  await screen.findByText('Round 1 · Door prizes · Batch 1 of 2 · 3 winners')
  await act(async () => fireEvent.mouseMove(window))
  const bar = screen.getByRole('toolbar')
  expect(bar.classList.contains('present-bar--off')).toBe(false)
  expect(within(bar).getByText('Screen 1 of 1 · all 3 shown')).toBeDefined()

  // Keys and clicks on the stage never draw.
  await key(' ')
  await key('Enter')
  await act(async () => fireEvent.click(document.querySelector('.present') as Element))
  expect(posts(calls)).toEqual([])

  fireEvent.click(await screen.findByRole('button', { name: 'Draw batch 2' }))
  const card = screen.getByRole('dialog', { name: 'Draw batch 2 of round 1?' })
  expect(within(card).getByText('3 winners, shown together')).toBeDefined()
  expect(within(card).getByText('From 9 entries: this round’s 3 winners are left out')).toBeDefined()
  expect(within(card).getByText('Locks in when you press Draw now, then a countdown')).toBeDefined()
  await key('Escape')
  expect(screen.queryByRole('dialog')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Draw batch 2' }))
  const draw = await screen.findByRole('button', { name: 'Draw now' })
  await vi.waitFor(() => expect((draw as HTMLButtonElement).disabled).toBe(false), { timeout: 3000 })
  await act(async () => fireEvent.click(draw))
  await vi.waitFor(() => expect(posts(calls)).toEqual([expect.objectContaining({ path: '/events/e1/rounds/1/batches', body: { batch: 2 } })]))
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

test('a draw the server refuses says why, and draws nothing else', async () => {
  publicApi(() => FIRST_OF_TWO, {
    'GET /events/e1/rounds/1': ok({ ...ROUND, winners: 6, drawn: 3, batches: [revealedBatch(1, ids(3))] }),
    'POST /events/e1/rounds/1/batches': {
      status: 409,
      body: { error: { code: 'conflict', message: 'round 1’s next batch is 3, not 2: another screen drew meanwhile, so nothing was drawn' } },
    },
  })
  await open()
  await screen.findByText('Round 1 · Door prizes · Batch 1 of 2 · 3 winners')
  await act(async () => fireEvent.mouseMove(window))
  fireEvent.click(await screen.findByRole('button', { name: 'Draw batch 2' }))
  const draw = await screen.findByRole('button', { name: 'Draw now' })
  await vi.waitFor(() => expect((draw as HTMLButtonElement).disabled).toBe(false), { timeout: 3000 })
  await act(async () => fireEvent.click(draw))
  expect((await screen.findByRole('alert')).textContent).toMatch(/another screen drew meanwhile/)
})

test('a draw another screen beat closes the card without an error: that batch stands', async () => {
  const calls = publicApi(() => FIRST_OF_TWO, {
    'GET /events/e1/rounds/1': ok({ ...ROUND, winners: 6, drawn: 3, batches: [revealedBatch(1, ids(3))] }),
    'POST /events/e1/rounds/1/batches': {
      status: 409,
      body: { error: { code: 'batch_already_drawn', message: 'another screen drew meanwhile' } },
    },
  })
  await open()
  await screen.findByText('Round 1 · Door prizes · Batch 1 of 2 · 3 winners')
  await act(async () => fireEvent.mouseMove(window))
  fireEvent.click(await screen.findByRole('button', { name: 'Draw batch 2' }))
  const draw = await screen.findByRole('button', { name: 'Draw now' })
  await vi.waitFor(() => expect((draw as HTMLButtonElement).disabled).toBe(false), { timeout: 3000 })
  await act(async () => fireEvent.click(draw))
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.queryByRole('alert')).toBeNull()
  expect(posts(calls)).toHaveLength(1)
})

test('a round with too few entries left for its next batch says why, and Draw now stays off', async () => {
  const calls = publicApi(() => FIRST_OF_TWO, {
    'GET /events/e1/rounds/1': ok({ ...ROUND, winners: 6, drawn: 3, eligible: 2, batches: [revealedBatch(1, ids(3))] }),
  })
  await open()
  await screen.findByText('Round 1 · Door prizes · Batch 1 of 2 · 3 winners')
  await act(async () => fireEvent.mouseMove(window))
  fireEvent.click(await screen.findByRole('button', { name: 'Draw batch 2' }))
  const card = screen.getByRole('dialog', { name: 'Draw batch 2 of round 1?' })

  const words = 'Round 1 has too few entries left to draw: only 2 can win, and the next batch needs 3.'
  expect(within(card).getByRole('alert').textContent).toBe(words)
  await vi.waitFor(() => expect(within(card).queryByText(/^Checking the connection/)).toBeNull(), { timeout: 3000 })
  const draw = within(card).getByRole('button', { name: 'Draw now' }) as HTMLButtonElement
  expect(draw.disabled).toBe(true)
  await act(async () => fireEvent.click(draw))
  expect(posts(calls)).toEqual([])
})

test('Tab brings up the bar for the keyboard, and the confirm card takes focus', async () => {
  publicApi(() => FIRST_OF_TWO, {
    'GET /events/e1/rounds/1': ok({ ...ROUND, winners: 6, drawn: 3, batches: [revealedBatch(1, ids(3))] }),
  })
  await open()
  await screen.findByText('Round 1 · Door prizes · Batch 1 of 2 · 3 winners')
  await key('Tab')
  const bar = screen.getByRole('toolbar')
  expect(bar.classList.contains('present-bar--off')).toBe(false)
  fireEvent.click(await screen.findByRole('button', { name: 'Draw batch 2' }))
  const card = screen.getByRole('dialog', { name: 'Draw batch 2 of round 1?' })
  expect(card.getAttribute('aria-modal')).toBe('true')
  expect(document.activeElement).toBe(card)
})

test('once every round is drawn, Finish the draw puts up the thank-you screen; Back returns', async () => {
  publicApi(() => TWELVE, {
    'GET /events/e1/rounds/1': ok({ ...ROUND, winners: 12, batch_size: 12, drawn: 12, batches: [{ ...revealedBatch(1, ids(12)), batch_size: 12 }] }),
  })
  await open()
  await screen.findByText('GB-0001')
  await key('ArrowRight')
  await act(async () => fireEvent.mouseMove(window))
  fireEvent.click(await screen.findByRole('button', { name: 'Finish the draw' }))
  const card = screen.getByRole('dialog', { name: 'Finish the draw?' })
  expect(within(card).getByText('The projector shows the thank-you screen')).toBeDefined()
  await act(async () => fireEvent.click(within(card).getByRole('button', { name: 'Finish the draw' })))
  expect(screen.getByRole('heading', { name: 'That’s the draw.' })).toBeDefined()
  expect(within(screen.getByRole('toolbar')).getByText('All rounds done')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(screen.getByText('GB-0011')).toBeDefined()
})

describe('the next step and its confirm card', () => {
  const state = (overrides: Partial<RoundState>): RoundState => ({ ...ROUND, drawn: 0, eligible: 12, ...overrides })

  test('the first round still short of winners: start it, or draw its next batch; then finish', () => {
    expect(nextAction([])).toBeNull()
    const start = nextAction([state({ number: 1, prize: 'Raffle prizes' })])
    expect(start && actionLabel(start)).toBe('Start round 1 · Raffle prizes')
    const later = nextAction([state({ drawn: 3, batches: [revealedBatch(1, ids(3)) as RoundState['batches'][number]], winners: 6 })])
    expect(later && actionLabel(later)).toBe('Draw batch 2')
    expect(nextAction([state({ drawn: 3 })])).toEqual({ kind: 'finish' })
  })

  test('after a void, the set-aside batch is locked in again, not the round started', () => {
    const aside = { ...revealedBatch(1, ids(3)), status: 'VOIDED' } as RoundState['batches'][number]
    const action = nextAction([state({ number: 2, prize: 'Door prizes', batches: [aside] })])
    expect(action).toMatchObject({ kind: 'again', batch: 1 })
    expect(action && actionLabel(action)).toBe('Lock in batch 1 again')
    expect(action && confirmOf(action, 'batch', 55).title).toBe('Lock in batch 1 of round 2 again?')
  })

  test('a draw is blocked once redraws leave too few entries for the next batch', () => {
    const redrawn = { ...revealedBatch(1, ids(3)), round: 2, replacements: [{}] } as unknown as RoundState['batches'][number]
    const round2 = state({ number: 2, winners: 6, drawn: 3, eligible: 2, batches: [redrawn] })
    expect(confirmOf({ kind: 'draw', round: round2, batch: 2 }, 'batch', 10).blocked).toBe(
      'Round 2 has too few entries left to draw: only 2 can win, and the next batch needs 3. Void batch 1 to put its entries back.',
    )
    expect(confirmOf({ kind: 'draw', round: { ...round2, eligible: 3 }, batch: 2 }, 'batch', 10).blocked).toBeNull()
    expect(confirmOf({ kind: 'finish' }, 'batch', 10).blocked).toBeNull()
  })

  test('a round not started that can’t have all its winners is blocked until it is edited', () => {
    const round2 = state({ number: 2, winners: 7, batch_size: 7, eligible: 6 })
    expect(confirmOf({ kind: 'start', round: round2, batch: 1 }, 'batch', 10).blocked).toBe(
      'Round 2 · Door prizes asks for 7 winners, but only 6 entries are left once earlier rounds’ 4 winners are left out.',
    )
    expect(confirmOf({ kind: 'start', round: { ...round2, winners: 6 }, batch: 1 }, 'batch', 10).blocked).toBeNull()
  })

  test('nothing is offered while a batch counts down', () => {
    const counting = { ...revealedBatch(1, []), status: 'COMMITTED' } as RoundState['batches'][number]
    expect(nextAction([state({ batches: [counting] })])).toBeNull()
  })

  test('the card says how many, how they’re shown and who can win', () => {
    const round2 = state({ number: 2, prize: 'Grand prize', winners: 1, batch_size: 1, eligible: 1260, prior_winners: 'EXCLUDE' })
    const confirm = confirmOf({ kind: 'start', round: round2, batch: 1 }, 'one', 1284)
    expect(confirm.title).toBe('Start round 2 · Grand prize?')
    expect(confirm.lines).toEqual([
      '1 winner, revealed one at a time',
      'From 1,260 entries: 24 winners of earlier rounds are left out',
      'Locks in when you press Draw now, then a countdown',
    ])
    // Round 1's second batch after 3 winners and 2 redrawn no-shows: 5 left out, said as such.
    const redrawn = { ...revealedBatch(1, ids(3)), replacements: [{}, {}] } as unknown as RoundState['batches'][number]
    const second = confirmOf({ kind: 'draw', round: state({ winners: 6, drawn: 3, eligible: 50, batches: [redrawn] }), batch: 2 }, 'batch', 55)
    expect(second.lines[1]).toBe('From 50 entries: this round’s 3 winners and 2 redrawn no-shows are left out')
    const later = state({ number: 2, winners: 2, batch_size: 1, drawn: 1, eligible: 40, batches: [{ ...redrawn, round: 2 }] })
    expect(confirmOf({ kind: 'draw', round: later, batch: 2 }, 'batch', 55).lines[1]).toBe(
      'From 40 entries: this round’s 3 winners, 2 redrawn no-shows and 10 winners of earlier rounds are left out',
    )
    const again = confirmOf({ kind: 'draw', round: state({ number: 2, winners: 24, batch_size: 24, prior_winners: 'INCLUDE', eligible: 1284 }), batch: 2 }, 'batch', 1284)
    expect(again.lines.slice(0, 2)).toEqual(['24 winners, shown 10 at a time', 'From all 1,284 entries: earlier winners can win again, as set for this round'])
  })
})

test('before the list is locked in, the projector says so, links to Lock in, and offers no draw', async () => {
  const empty = { version: 1, index: index(1, []), results: [] }
  publicApi(() => empty, {
    'GET /events/e1': ok({ ...EVENT, frozen_at: null }),
    'GET /events/e1/rounds/1': ok({ ...ROUND, drawn: 0 }),
  })
  await open()
  await screen.findByRole('heading', { name: 'The list isn’t locked in yet.' })
  expect(screen.getByRole('link', { name: 'Go to Lock in' }).getAttribute('href')).toBe(`${window.location.origin}/events/e1/setup/lock`)
  expect(screen.getByRole('img', { name: QR })).toBeDefined()
  expect(screen.queryByText(/in the bowl/)).toBeNull() // nothing to count before the list is locked in
  expect(screen.queryByText('Live')).toBeNull()
  expect(screen.queryByText('Starts in a moment')).toBeNull()
  await act(async () => fireEvent.mouseMove(window))
  expect(screen.queryByRole('button', { name: /Start round/ })).toBeNull()
})

test('the presenter tells the console which batches it has gone past', async () => {
  const one = result(3)
  const two = result(4, { batch: 2, winners: ids(3, 4) })
  const rounds = [{ round: 1, prize: 'Door prizes', winners: 6, batchSize: 3, priorWinners: 'EXCLUDE' as const, liveView: true }]
  publicApi(() => ({ version: 4, index: index(4, [one, two], rounds), results: [one, two] }))
  await open()
  await screen.findByText('GB-0004')
  await vi.waitFor(() =>
    expect(heard).toContainEqual(expect.objectContaining({ type: 'status', showing: expect.objectContaining({ batch: 2 }), past: ['1/1'] })),
  )
})

// --- the bowl on the stage ------------------------------------------------------------------

/** A device that prefers reduced motion: nothing flies, so each winner lands at once. */
function preferReducedMotion() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

const tiles = () => [...document.querySelectorAll('.projector-tile')]
const waiting = () => tiles().filter((tile) => tile.classList.contains('projector-tile--waiting')).length

test('each tile shows once the bowl has lifted its winner into it, in the locked-in order', async () => {
  const three = result(6)
  publicApi(() => ({ version: 6, index: index(6, [three]), results: [three] }))
  await open()
  await screen.findByText('Round 1 · Door prizes · Batch 1 of 1 · 3 winners')
  expect(waiting()).toBe(3)
  await vi.waitFor(() => expect(waiting()).toBe(2), { timeout: 4000 })
  expect(tiles()[0].classList.contains('projector-tile--waiting')).toBe(false)
  await vi.waitFor(() => expect(waiting()).toBe(0), { timeout: 4000 })
})

test('a redraw lifts one ball, into the redrawn winner’s tile, and the bowl isn’t refilled', async () => {
  const refill = vi.spyOn(BowlAnimator.prototype as unknown as { refill: () => void }, 'refill')
  const three = result(6, { commitment: { beaconRound: 12483281, batchSize: 3, poolSize: 9 } })
  let state = { version: 6, index: index(6, [three]), results: [three] }
  publicApi(() => state)
  await open()
  await screen.findByText('Round 1 · Door prizes · Batch 1 of 1 · 3 winners')
  await vi.waitFor(() => expect(waiting()).toBe(0), { timeout: 5000 })
  const fills = refill.mock.calls.length

  const redrawn = result(7, {
    commitment: three.commitment,
    winners: ['GB-0001', 'GB-0404', 'GB-0003'],
    replacements: [{ entryId: 'GB-0002', replacedBy: 'GB-0404', reason: 'Not here' }],
  })
  state = { version: 7, index: index(7, [redrawn]), results: [redrawn] }
  const tile = await screen.findByText('GB-0404', undefined, { timeout: 5000 })
  expect(tile.closest('.projector-tile--waiting')).not.toBeNull()
  expect(waiting()).toBe(1)
  await vi.waitFor(() => expect(waiting()).toBe(0), { timeout: 4000 })
  expect(refill.mock.calls.length).toBe(fills)
  refill.mockRestore()
})

test('once a screen’s winners are up, the room is told how many more come on the next', async () => {
  preferReducedMotion()
  publicApi(() => TWELVE)
  await open()
  await screen.findByText('2 more →')
  expect(screen.getByText('on the next screen')).toBeDefined()
  expect(waiting()).toBe(0)
  await key('ArrowRight')
  await screen.findByText('GB-0012')
  expect(screen.queryByText(/more →/)).toBeNull()
})

test('the count under the bowl: the operator’s words, or the public pool size alone without them', async () => {
  const counting = result(7, { batch: 2, status: 'COMMITTED', beacon: null, winners: [], commitment: { beaconRound: 99999999, batchSize: 3, poolSize: 9 } })
  const done = result(6)
  const rounds = [{ round: 1, prize: 'Door prizes', winners: 6, batchSize: 3, priorWinners: 'EXCLUDE' as const, liveView: true }]
  const state = { version: 7, index: index(7, [done, counting], rounds), results: [done, counting] }
  publicApi(() => state, {
    'GET /events/e1/rounds/1': ok({ ...ROUND, winners: 6, drawn: 3, eligible: 9, batches: [revealedBatch(1, ids(3)), { ...revealedBatch(2, []), status: 'COMMITTED' }] }),
  })
  await open()
  await screen.findByText('9 in the bowl')
  expect(screen.getByText('3 winners left out')).toBeDefined()
  cleanup()

  // Not on the event any more: the pool size from the public record, and nobody said left out.
  publicApi(() => state, { 'GET /events/e1/rounds/1': { status: 403, body: { error: { code: 'forbidden', message: 'no' } } } })
  await open()
  await screen.findByText('9 in the bowl')
  expect(screen.queryByText(/left out/)).toBeNull()
})

test('signed out of the event’s rounds, nothing counts the bowl before lock-in', async () => {
  const empty = { version: 1, index: index(1, []), results: [] }
  const calls = publicApi(() => empty, { 'GET /events/e1/rounds/1': { status: 403, body: { error: { code: 'forbidden', message: 'no' } } } })
  await open()
  await screen.findByRole('heading', { name: 'Starts in a moment' })
  await vi.waitFor(() => expect(calls.some((c) => c.path === '/events/e1/rounds/1')).toBe(true))
  await act(async () => {})
  expect(screen.queryByText(/in the bowl/)).toBeNull()
})
