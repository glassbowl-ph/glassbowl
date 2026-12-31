import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'

import { API_URL, type Batch, type RoundState } from '../api'
import { BowlAnimator } from '../components/bowl/animator'
import { channelName, type PresenterMessage } from '../presenter/channel'
import { routerAt } from '../test/router'
import { fakeApi, ok, type Reply } from '../test/fakeApi'

/** Stands in for the browser's EventSource; tests push records and drop the connection. */
class FakeEventSource {
  static CLOSED = 2
  static instances: FakeEventSource[] = []
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((message: MessageEvent) => void) | null = null
  onerror: (() => void) | null = null
  listeners: Record<string, ((message: MessageEvent) => void)[]> = {}

  readonly url: string

  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }

  addEventListener(type: string, listener: (message: MessageEvent) => void) {
    ;(this.listeners[type] ??= []).push(listener)
  }

  close() {
    this.readyState = FakeEventSource.CLOSED
  }

  open() {
    this.readyState = 1
    this.onopen?.()
  }

  /** The connection drops; ``refused``: the server answered with an error, so the browser gives up. */
  drop(refused = false) {
    this.readyState = refused ? FakeEventSource.CLOSED : 0
    this.onerror?.()
  }

  send(seq: number, type: string, payload: object) {
    const data = JSON.stringify({ seq, type, at: new Date().toISOString(), payload })
    for (const listener of this.listeners[type] ?? []) listener(new MessageEvent(type, { data }))
  }
}

const stream = () => FakeEventSource.instances.at(-1)!
/** Waits for the console to open its stream (an effect after the first render). */
const streamOpened = () => vi.waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThan(0))

const SIGNED_IN = {
  'GET /health': ok({ status: 'ok' }),
  'GET /me': ok({ id: 'a1', email: 'jo@example.com' }),
}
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
  entry_count: 409,
  limits: { entries: 3000, rounds: null, operators: true, logo: true },
}
const ROUND: RoundState = {
  number: 1,
  prize: 'Door prizes',
  winners: 3,
  batch_size: 3,
  alternates: 3,
  prior_winners: 'EXCLUDE',
  live_view: true,
  reveal_mode: 'batch',
  drawn: 0,
  eligible: 409,
  batches: [],
}
const inSeconds = (s: number) => new Date(Date.now() + s * 1000).toISOString()
const batch = (overrides: Partial<Batch> = {}): Batch => ({
  round: 1,
  batch: 1,
  status: 'COMMITTED',
  batch_size: 3,
  beacon_round: 12483281,
  reveal_at: inSeconds(9),
  commitment_hash: 'cd'.repeat(32),
  winners: [],
  replacements: [],
  void_reason: null,
  ...overrides,
})
const WINNERS = [
  { id: 'GB-0088', label: 'Booth 12' },
  { id: 'GB-0251', label: 'Tita Rosa' },
  { id: 'GB-0399', label: 'Front desk' },
]
const REVEALED = batch({ status: 'REVEALED', winners: WINNERS, reveal_at: inSeconds(-5) })

function consoleApi(state: () => RoundState, more: Record<string, Reply | ((call: never) => Reply)> = {}) {
  return fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok(EVENT),
    'GET /events/e1/audit/head': ok({ seq: 7, hash: '00' }),
    'GET /events/e1/rounds': () => ok([state()]),
    'GET /events/e1/rounds/1': () => ok(state()),
    'GET /events/e1/draw-check': ok({ beacon_reachable: true, latest_round: 1, latest_at: inSeconds(-2) }),
    ...more,
  })
}

async function open(path = '/events/e1/console') {
  const router = await routerAt(path)
  render(<RouterProvider router={router} />)
  return router
}

const press = (name: string | RegExp) => act(async () => fireEvent.click(screen.getByRole('button', { name })))

beforeEach(() => {
  vi.unstubAllGlobals()
  FakeEventSource.instances = []
  vi.stubGlobal('EventSource', FakeEventSource)
  // jsdom has no canvas: the bowl draws nothing, and its winners land on timers.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

test('the pre-draw check runs, then a batch is locked in, counts down and is revealed', async () => {
  let state = ROUND
  const calls = consoleApi(() => state, {
    'POST /events/e1/rounds/1/batches': () => {
      state = { ...ROUND, batches: [batch()] }
      return { status: 201, body: batch() }
    },
  })
  await open()
  await screen.findByRole('heading', { name: 'Round 1 · Door prizes', level: 1 })
  await screen.findByText('This device can reach Glassbowl')
  expect(screen.getByText(/The public random number service answered/)).toBeDefined()
  await screen.findByText('The presenter window isn’t open yet', undefined, { timeout: 3000 })
  // Only the top bar's: the check's presenter row points there rather than repeating it.
  expect(screen.getAllByRole('button', { name: 'Open presenter window' })).toHaveLength(1)
  expect(screen.getByText(/Open it with Open presenter window at the top/)).toBeDefined()
  // Under the title, the round's settings, as in every state; why the checks matter goes with them.
  expect(screen.getByText('3 winners per batch · 1 batch · earlier winners left out · 409 entries can win')).toBeDefined()
  expect(screen.getByText(/^Before the first batch, we check/).closest('.console__checks')).not.toBeNull()
  expect(screen.getByText('Event Pass · up to 3,000')).toBeDefined()
  // The draw card comes before the checks, so it's in view on opening.
  const card = document.querySelector('.draw-card')!
  expect(card.compareDocumentPosition(document.querySelector('.checks')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(stream().url).toContain('/events/e1/stream?after=7')
  // The projector's colours: dark by default, light for a bright room, remembered for the event.
  const colours = screen.getByRole('group', { name: 'Projector colours' })
  expect((within(colours).getByRole('radio', { name: 'Dark' }) as HTMLInputElement).checked).toBe(true)
  fireEvent.click(within(colours).getByRole('radio', { name: 'Light' }))
  expect(screen.getByText('Light suits a bright room. Each winner shows on its own bright tile.')).toBeDefined()
  expect(localStorage.getItem('glassbowl-projector-theme-e1')).toBe('light')
  localStorage.clear()

  // Like the presenter's bar, the console asks before it locks anything in.
  const bowl = document.querySelector('.draw-card .bowl__canvas')
  expect(bowl).not.toBeNull()
  await press('Lock in and draw batch 1')
  const confirm = screen.getByRole('dialog', { name: 'Start round 1 · Door prizes?' })
  expect(within(confirm).getByText('3 winners, shown together')).toBeDefined()
  expect(within(confirm).getByText('From all 409 entries')).toBeDefined()
  expect(calls.some((c) => c.method === 'POST')).toBe(false)
  await act(async () => fireEvent.click(within(confirm).getByRole('button', { name: 'Draw now' })))
  expect(calls.some((c) => c.method === 'POST' && c.path === '/events/e1/rounds/1/batches')).toBe(true)
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  expect(screen.getByRole('heading', { name: 'Locked in · waiting for public random number #12,483,281' })).toBeDefined()
  expect(screen.getByText(/^0:\d\d$/)).toBeDefined()
  expect(screen.getByText('Locked in')).toBeDefined() // in the batch table
  // The draw card stays mounted through the first lock-in: the same bowl, not a new one.
  expect(document.querySelector('.draw-card .bowl__canvas')).toBe(bowl)

  state = { ...ROUND, drawn: 3, batches: [REVEALED] }
  await act(async () => stream().send(8, 'draw.reveal', { event: { type: 'reveal', round: 1, batch: 1 } }))
  await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  const result = screen.getByRole('region', { name: 'Batch 1 · drawn' })
  // The badge beside the heading says Drawn, so the heading shows only "Batch 1".
  expect(within(result).getByText('· drawn', { normalizer: (t) => t.trim() }).classList.contains('visually-hidden')).toBe(true)
  expect(within(result).getByText('GB-0251')).toBeDefined()
  expect(within(result).getByText('Tita Rosa')).toBeDefined()
  expect(within(result).getByText('drand round #12,483,281')).toBeDefined()
  // While the rows fill, nothing says the round is complete and the live region names nobody yet.
  expect(within(result).getAllByRole('listitem').some((row) => !row.classList.contains('winner-row--landed'))).toBe(true)
  expect(screen.queryByText('Every round is drawn.')).toBeNull()
  expect(screen.getByRole('status').textContent).toBe('Batch 1: the public random number is in.')
  // Once every winner has landed, both say so.
  await screen.findByText('Every round is drawn.', undefined, { timeout: 4000 })
  expect(screen.getByRole('status').textContent).toBe('Batch 1 drawn: GB-0088, GB-0251, GB-0399.')
  // With no round after it, the card has no primary action, so no bar along a phone's foot.
  expect(document.querySelector('.draw-card__primary')).toBeNull()
  expect(screen.getByRole('button', { name: /3 winners · complete/ })).toBeDefined()
}, 15_000) // it waits on real timers (the checks, then every winner landing): about 4 s unloaded

test('the round’s completion and Next wait for its last winner to land', async () => {
  const two = { ...ROUND, number: 2, prize: 'Hampers', batches: [] }
  let state: RoundState = { ...ROUND, batches: [batch()] }
  consoleApi(() => state, { 'GET /events/e1/rounds': () => ok([state, two]), 'GET /events/e1/rounds/2': ok(two) })
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  await streamOpened()
  state = { ...ROUND, drawn: 3, batches: [REVEALED] }
  await act(async () => stream().send(8, 'draw.reveal', { event: { type: 'reveal', round: 1, batch: 1 } }))
  await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  expect(screen.queryByText('Round 1 complete.')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Next: Round 2 · Hampers' })).toBeNull()
  await screen.findByRole('button', { name: 'Next: Round 2 · Hampers' }, { timeout: 4000 })
  expect(screen.getByText('Round 1 complete.')).toBeDefined()
  expect(screen.queryByText('Every round is drawn.')).toBeNull()
  await press('Next: Round 2 · Hampers')
  await screen.findByRole('heading', { name: 'Round 2 · Hampers', level: 1 })
})

test('a round after the one being drawn says to draw that one first', async () => {
  const two = { ...ROUND, number: 2, prize: 'Hampers', batches: [] }
  consoleApi(() => ({ ...ROUND, batches: [REVEALED], drawn: 3, winners: 6 }), {
    'GET /events/e1/rounds': () => ok([{ ...ROUND, batches: [REVEALED], drawn: 3, winners: 6 }, two]),
    'GET /events/e1/rounds/2': ok(two),
  })
  await open()
  await screen.findByRole('heading', { name: 'Round 1 · Door prizes', level: 1 })
  await press(/^Round 2 · Hampers/)
  await screen.findByText(/^Draw round 1 first: rounds are drawn in order\./)
})

test('after a redraw, focus goes to the draw card’s status heading', async () => {
  const two: RoundState = { ...ROUND, winners: 6, drawn: 3, batches: [REVEALED] }
  consoleApi(() => two, {
    'POST /events/e1/rounds/1/batches/1/redraws': () =>
      ok({
        ...two,
        batches: [
          {
            ...REVEALED,
            winners: [WINNERS[0], { id: 'GB-0402', label: 'Lou' }, WINNERS[2]],
            replacements: [{ entry: WINNERS[1], replaced_by: { id: 'GB-0402', label: 'Lou' }, reason: 'Not here' }],
          },
        ],
      }),
  })
  await open()
  await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  screen.getByRole('button', { name: 'Redraw Tita Rosa, GB-0251' }).focus()
  await press('Redraw Tita Rosa, GB-0251')
  const dialog = screen.getByRole('dialog', { name: 'Redraw a winner' })
  fireEvent.click(within(dialog).getByLabelText('Not there when called'))
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Redraw GB-0251' })))
  await vi.waitFor(() => expect(document.activeElement?.id).toBe('draw-status'))
  expect(document.activeElement?.textContent).toBe('Batch 1 · drawn')
})

test('a revealed batch links to its winners as CSV', async () => {
  consoleApi(() => ({ ...ROUND, drawn: 3, batches: [REVEALED] }))
  await open()
  await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  const links = screen.getAllByRole('link', { name: /Download winners \(CSV\)/ })
  expect(links).toHaveLength(2) // the result card and the batch table
  for (const link of links) {
    expect(link.getAttribute('href')).toBe(`${API_URL}/events/e1/rounds/1/batches/1/winners.csv`)
  }
})

test('the tab is titled with the console and the event’s name', async () => {
  consoleApi(() => ROUND)
  await open()
  await screen.findByRole('heading', { name: 'Round 1 · Door prizes', level: 1 })
  expect(document.title).toBe('Console · Spring Fair · Glassbowl')
})

test('moving to an event that fails to load titles the tab as not available, without the last event’s name', async () => {
  consoleApi(() => ROUND, { 'GET /events/e2/audit/head': { status: 404, body: { error: { code: 'not_found', message: 'no such event' } } } })
  const router = await open()
  await screen.findByRole('heading', { name: 'Round 1 · Door prizes', level: 1 })
  await act(() => router.navigate('/events/e2/console'))
  await screen.findByRole('heading', { name: 'This event isn’t available' })
  expect(document.title).toBe('Not available · Glassbowl')
})

test('a voided or waiting batch has no winners link', async () => {
  const voided = batch({ batch: 1, status: 'VOIDED', void_reason: 'test' })
  consoleApi(() => ({ ...ROUND, batches: [voided, batch({ batch: 2 })] }))
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 2…' })
  expect(screen.queryByRole('link', { name: /Download winners/ })).toBeNull()
})

test('when drand can’t be reached, drawing waits for a passing check', async () => {
  let reachable = false
  consoleApi(() => ROUND, {
    'GET /events/e1/draw-check': () =>
      ok(
        reachable
          ? { beacon_reachable: true, latest_round: 1, latest_at: inSeconds(-1) }
          : { beacon_reachable: false, latest_round: null, latest_at: null },
      ),
  })
  await open()
  await screen.findByText('Glassbowl can’t reach the random number', undefined, { timeout: 3000 })
  expect(screen.getByRole('button', { name: 'Lock in and draw batch 1' })).toHaveProperty('disabled', true)
  reachable = true
  await press('Run the checks again')
  await screen.findByText('Glassbowl can reach the random number', undefined, { timeout: 3000 })
  await vi.waitFor(() =>
    expect(screen.getByRole('button', { name: 'Lock in and draw batch 1' })).toHaveProperty('disabled', false),
  )
})

test('after a dropped connection, the console shows the result the server finished meanwhile', async () => {
  let state: RoundState = { ...ROUND, batches: [batch()] }
  consoleApi(() => state)
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  await streamOpened()
  act(() => stream().drop())
  expect(screen.getByText(/Connection lost. Reconnecting…/)).toBeDefined()

  state = { ...ROUND, drawn: 3, batches: [REVEALED] }
  await act(async () => stream().open())
  await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  expect(screen.queryByText(/Connection lost/)).toBeNull()
})

test('a winner is redrawn with a reason, and the table shows who they were replaced by', async () => {
  const two: RoundState = { ...ROUND, winners: 6, drawn: 3, batches: [REVEALED] }
  const calls = consoleApi(() => two, {
    'POST /events/e1/rounds/1/batches/1/redraws': () =>
      ok({
        ...two,
        batches: [
          {
            ...REVEALED,
            winners: [WINNERS[0], { id: 'GB-0402', label: 'Lou' }, WINNERS[2]],
            replacements: [{ entry: WINNERS[1], replaced_by: { id: 'GB-0402', label: 'Lou' }, reason: 'Not here' }],
          },
        ],
      }),
  })
  await open()
  await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  expect(screen.getByRole('button', { name: 'Lock in and draw batch 2' })).toBeDefined()

  // Each winner's row has its own Redraw, which picks that winner in the dialog.
  await press('Redraw Tita Rosa, GB-0251')
  const dialog = screen.getByRole('dialog', { name: 'Redraw a winner' })
  expect((within(dialog).getByLabelText('Winner who can’t take the prize') as HTMLSelectElement).value).toBe('GB-0251')
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Redraw GB-0251' })))
  expect(within(dialog).getByText('Pick a reason. It goes on the public record.')).toBeDefined()
  expect(within(dialog).getByText(/GB-0251 stays listed, struck through, and can’t win again this round/)).toBeDefined()

  fireEvent.click(within(dialog).getByLabelText('Other'))
  fireEvent.change(within(dialog).getByLabelText('Reason, in a few words (required)'), { target: { value: ' Not here ' } })
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Redraw GB-0251' })))
  expect(calls.find((c) => c.path.endsWith('/redraws'))?.body).toEqual({ entry_id: 'GB-0251', reason: 'Not here' })
  const table = screen.getByRole('region', { name: 'Batches' })
  await vi.waitFor(() => expect(within(table).getAllByRole('row')[1].textContent).toContain('GB-0088GB-0251 redrawn, replaced by →GB-0402GB-0399'))
  expect(within(table).getByText('GB-0251 redrawn: Not here, so the next in locked-in order won.')).toBeDefined()
  expect(within(table).getByText('1 redraw')).toBeDefined()
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('a redraw lifts one ball, into the redrawn winner’s row, and the bowl isn’t refilled', async () => {
  const refill = vi.spyOn(BowlAnimator.prototype as unknown as { refill: () => void }, 'refill')
  const redrawn: RoundState = {
    ...ROUND,
    winners: 6,
    drawn: 3,
    eligible: 405,
    batches: [
      {
        ...REVEALED,
        winners: [WINNERS[0], { id: 'GB-0402', label: 'Lou' }, WINNERS[2]],
        replacements: [{ entry: WINNERS[1], replaced_by: { id: 'GB-0402', label: 'Lou' }, reason: 'Not here' }],
      },
    ],
  }
  consoleApi(() => ({ ...ROUND, winners: 6, drawn: 3, eligible: 406, batches: [REVEALED] }), {
    'POST /events/e1/rounds/1/batches/1/redraws': () => ok(redrawn),
  })
  await open()
  const result = await screen.findByRole('region', { name: 'Batch 1 · drawn' })
  const rows = () => within(result).getAllByRole('listitem').map((row) => row.classList.contains('winner-row--landed'))
  // Drawn before the console opened: every winner in place, and the count after them.
  expect(rows()).toEqual([true, true, true])
  expect(screen.getByText('406 in the bowl')).toBeDefined()
  const fills = refill.mock.calls.length

  await press('Redraw Tita Rosa, GB-0251')
  const dialog = screen.getByRole('dialog', { name: 'Redraw a winner' })
  fireEvent.click(within(dialog).getByLabelText('Not there when called'))
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Redraw GB-0251' })))
  await within(result).findByText('Lou')
  expect(rows()).toEqual([true, false, true])
  await vi.waitFor(() => expect(rows()).toEqual([true, true, true]), { timeout: 3000 })
  expect(screen.getByText('405 in the bowl')).toBeDefined()
  expect(refill.mock.calls.length).toBe(fills)
})

test('voiding needs a reason, which goes on the public record', async () => {
  const drawing: RoundState = { ...ROUND, batches: [batch()] }
  const calls = consoleApi(() => drawing, {
    'POST /events/e1/rounds/1/batches/1/void': () =>
      ok({ ...drawing, batches: [batch({ status: 'VOIDED', void_reason: 'Wrong table' })] }),
  })
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  // Void sits in the batches table, on the newest batch's row, away from the card's main action.
  const voidButton = screen.getByRole('button', { name: 'Void batch 1' })
  expect(voidButton.closest('.draw-card__actions')).toBeNull()
  expect(voidButton.closest('tr')?.querySelector('.batches__batch')?.textContent).toBe('Batch 1')
  await press('Void batch 1')
  const dialog = screen.getByRole('dialog', { name: 'Void batch 1? It will be set aside' })
  expect(within(dialog).getByText('Voids are counted publicly, with the reason. This would be the first in this event.')).toBeDefined()
  fireEvent.click(within(dialog).getByLabelText('Other'))
  fireEvent.change(within(dialog).getByLabelText('Reason, in a few words (required)'), { target: { value: 'Wrong table' } })
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Void batch 1' })))
  expect(calls.find((c) => c.path.endsWith('/void'))?.body).toEqual({ reason: 'Wrong table' })
  await screen.findByText(/Batch 1 was set aside: Wrong table/)
  expect(screen.getByRole('heading', { name: 'Ready to lock in batch 1 again' })).toBeDefined()
  expect(screen.getByRole('status').textContent).toBe('Set aside: batch 1.')
  // Its confirm names locking the set-aside batch in again, as the card does, not starting the round.
  await press('Lock in and draw batch 1')
  const again = screen.getByRole('dialog', { name: 'Lock in batch 1 of round 1 again?' })
  expect(within(again).getByRole('button', { name: 'Draw now' })).toBeDefined()
})

test('the projector’s colours can be switched mid-round', async () => {
  consoleApi(() => ({ ...ROUND, winners: 6, drawn: 3, batches: [REVEALED] }))
  await open()
  await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  const colours = screen.getByRole('group', { name: 'Projector colours' })
  expect(screen.getByRole('group', { name: 'Reveal on the projector' })).toBeDefined()
  fireEvent.click(within(colours).getByRole('radio', { name: 'Light' }))
  expect(localStorage.getItem('glassbowl-projector-theme-e1')).toBe('light')
  localStorage.clear()
})

test('only the newest batch’s row has Void', async () => {
  const second = batch({ batch: 2, status: 'REVEALED', winners: [{ id: 'GB-0102', label: 'Ana' }], reveal_at: inSeconds(-2) })
  consoleApi(() => ({ ...ROUND, winners: 9, drawn: 4, batches: [REVEALED, second] }))
  await open()
  await screen.findByRole('heading', { name: 'Batch 2 · drawn' })
  const rows = screen.getAllByRole('row').filter((row) => row.querySelector('.batches__batch'))
  expect(within(rows[0]).queryByRole('button', { name: /^Void/ })).toBeNull()
  expect(within(rows[1]).getByRole('button', { name: 'Void batch 2' })).toBeDefined()
  expect(screen.getAllByRole('button', { name: /^Void batch/ })).toHaveLength(1)
})

test('an operator draws, voids and adds rounds, as the owner does', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, role: 'operator' }),
    'GET /events/e1/audit/head': ok({ seq: 1, hash: '00' }),
    'GET /events/e1/rounds': ok([ROUND]),
    'GET /events/e1/rounds/1': ok({ ...ROUND, batches: [batch()] }),
  })
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  expect(screen.getByRole('button', { name: 'Void batch 1' })).toBeDefined()
  expect(screen.getByRole('button', { name: 'Add round' })).toBeDefined()
  await press('Void batch 1')
  const dialog = screen.getByRole('dialog', { name: 'Void batch 1? It will be set aside' })
  expect(dialog.textContent).not.toMatch(/owner/)
})

test('the owner edits a round that hasn’t started, from the round list', async () => {
  let round: RoundState = ROUND
  const calls = consoleApi(() => round, {
    'PUT /events/e1/rounds/1': (call: { body: Partial<RoundState> }) => {
      round = { ...ROUND, ...call.body }
      return ok(round)
    },
  })
  await open()
  await screen.findByRole('button', { name: 'Edit round 1' })
  await press('Edit round 1')
  const dialog = screen.getByRole('dialog', { name: 'Edit round 1' })
  expect((within(dialog).getByLabelText('Prize') as HTMLInputElement).value).toBe('Door prizes')
  fireEvent.change(within(dialog).getByLabelText('Prize'), { target: { value: 'Hampers' } })
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Save round' })))
  expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ prize: 'Hampers', winners: 3, batch_size: 3 })
  await screen.findByRole('button', { name: /Round 1 · Hampers/ })
  expect(screen.queryByRole('dialog', { name: 'Edit round 1' })).toBeNull()
})

test('Edit goes away as soon as the round’s first batch is locked in', async () => {
  let round: RoundState = ROUND
  consoleApi(() => round)
  await open()
  await screen.findByRole('button', { name: 'Edit round 1' })
  await streamOpened()
  round = { ...ROUND, batches: [batch()] }
  await act(async () => stream().send(8, 'draw.commit', { event: { type: 'commit', round: 1, batch: 1 } }))
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Edit round 1' })).toBeNull())
})

test('a round with a batch, even a voided one, can’t be edited', async () => {
  consoleApi(() => ({ ...ROUND, batches: [batch({ status: 'VOIDED', void_reason: 'Wrong table' })] }))
  await open()
  await screen.findByRole('button', { name: /Round 1 · Door prizes/ })
  expect(screen.queryByRole('button', { name: 'Edit round 1' })).toBeNull()
})

test('an edit that races a draw shows why it was refused', async () => {
  consoleApi(() => ROUND, {
    'PUT /events/e1/rounds/1': {
      status: 409,
      body: { error: { code: 'conflict', message: 'round 1 has started; its settings are fixed', details: {} } },
    },
  })
  await open()
  await screen.findByRole('button', { name: 'Edit round 1' })
  await press('Edit round 1')
  const dialog = screen.getByRole('dialog', { name: 'Edit round 1' })
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Save round' })))
  expect(within(dialog).getByRole('alert').textContent).toMatch(/has started/)
})

test('an operator gets Edit on a round that hasn’t started, too', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, role: 'operator' }),
    'GET /events/e1/audit/head': ok({ seq: 1, hash: '00' }),
    'GET /events/e1/rounds': ok([ROUND]),
    'GET /events/e1/rounds/1': ok(ROUND),
    'GET /events/e1/draw-check': ok({ beacon_reachable: true, latest_round: 1, latest_at: inSeconds(-2) }),
  })
  await open()
  await screen.findByRole('button', { name: 'Edit round 1' })
  await press('Edit round 1')
  expect(screen.getByRole('dialog', { name: 'Edit round 1' })).toBeDefined()
})

test('an event still being set up has no console yet: its operator goes to setup', async () => {
  fakeApi({
    ...SIGNED_IN,
    'GET /events/e1': ok({ ...EVENT, frozen_at: null, pool_root: null, role: 'operator' }),
    'GET /events/e1/audit/head': ok({ seq: 1, hash: '00' }),
    'GET /events/e1/rounds': ok([]),
    'GET /events/e1/entries': ok({ total: 0, frozen: false, entries: [] }),
  })
  const router = await open()
  await screen.findByRole('heading', { name: 'Set up the rounds', level: 1 })
  expect(router.state.location.pathname).toBe('/events/e1/setup/rounds')
})

test('a result that the stream never delivers is fetched once it’s late', async () => {
  let reads = 0
  const late = { ...ROUND, batches: [batch({ reveal_at: inSeconds(-10) })] }
  consoleApi(() => (++reads > 1 ? { ...ROUND, drawn: 3, batches: [REVEALED] } : late))
  await open()
  await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  expect(screen.getByRole('status').textContent).toBe('Batch 1 drawn: GB-0088, GB-0251, GB-0399.')
})

test('the same record twice reloads once', async () => {
  let reads = 0
  consoleApi(() => {
    reads++
    return { ...ROUND, batches: [batch()] }
  })
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  await streamOpened()
  const before = reads
  await act(async () => {
    stream().send(9, 'draw.redraw', { event: { type: 'redraw', round: 1, batch: 1 } })
    stream().send(9, 'draw.redraw', { event: { type: 'redraw', round: 1, batch: 1 } })
  })
  await vi.waitFor(() => expect(reads).toBe(before + 1))
})

test('a refused stream is retried after a pause, from the last record seen', async () => {
  consoleApi(() => ({ ...ROUND, batches: [batch()] }))
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  await streamOpened()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    await act(async () => stream().send(12, 'round.configured', {}))
    act(() => stream().drop(true))
    expect(FakeEventSource.instances).toHaveLength(1)
    await act(() => vi.advanceTimersByTimeAsync(3100))
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(2))
    expect(stream().url).toContain('after=12')
  } finally {
    vi.useRealTimers()
  }
})

const NOT_FOUND = { status: 404, body: { error: { code: 'not_found', message: 'no such event' } } }
const MEMBERS = [
  { account_id: 'a0', email: 'jo@example.com', role: 'owner', signed_in: true, invite_email_failed: false },
  { account_id: 'a1', email: 'cy@example.com', role: 'operator', signed_in: true, invite_email_failed: false },
]
/** Buttons that would act on the event: none may stay once the operator is removed. */
const actionButtons = () => screen.queryAllByRole('button', { name: /lock in|draw|void|redraw|add round/i })

/** An operator's console, until ``remove()``: from then every event endpoint answers 404. */
function removableConsole(
  more: Record<string, Reply | ((call: never) => Reply)> = {},
  state: () => RoundState = () => ({ ...ROUND, batches: [batch()] }),
) {
  let removed = false
  const calls = consoleApi(state, {
    'GET /events/e1': () => (removed ? NOT_FOUND : ok({ ...EVENT, role: 'operator' })),
    'GET /events/e1/members': () => (removed ? NOT_FOUND : ok(MEMBERS)),
    ...more,
  })
  return { calls, remove: () => (removed = true) }
}

/** Holds back the next ``GET /events/e1`` (the access check) until ``release()``, so a test can see
 * what the console shows while it waits. */
function holdAccessCheck() {
  const fetchNow = globalThis.fetch
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if ((init.method ?? 'GET') === 'GET' && url.endsWith('/events/e1')) await held
    return fetchNow(url, init)
  })
  return { release: () => act(async () => release()) }
}

test('a removed operator’s console says so after the stream is refused, and nothing stays live', async () => {
  const { remove } = removableConsole()
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  await streamOpened()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    remove()
    act(() => stream().drop(true))
    await act(() => vi.advanceTimersByTimeAsync(3100))
    await screen.findByRole('heading', { name: 'You’re no longer on Spring Fair' })
    expect(screen.getByText(/The owner removed you, or the event was closed\. Ask jo@example\.com if that’s a mistake\./)).toBeDefined()
    expect(screen.getByRole('link', { name: 'Go to your events' })).toBeDefined()
    expect(actionButtons()).toHaveLength(0)
    expect(document.title).toBe('No longer on this event · Glassbowl')
    await act(() => vi.advanceTimersByTimeAsync(120_000))
    expect(FakeEventSource.instances).toHaveLength(1)
  } finally {
    vi.useRealTimers()
  }
})

test('without the owner’s address the removed state asks the event’s owner', async () => {
  const { remove } = removableConsole({ 'GET /events/e1/members': { status: 500 } })
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  await streamOpened()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    remove()
    act(() => stream().drop(true))
    await act(() => vi.advanceTimersByTimeAsync(3100))
    await screen.findByText(/Ask the event’s owner if that’s a mistake\./)
  } finally {
    vi.useRealTimers()
  }
})

test('a lock-in refused because the operator was removed shows the removed state', async () => {
  const { remove } = removableConsole({ 'POST /events/e1/rounds/1/batches': NOT_FOUND }, () => ROUND)
  await open()
  await vi.waitFor(() =>
    expect(screen.getByRole('button', { name: 'Lock in and draw batch 1' })).toHaveProperty('disabled', false),
  )
  remove()
  await press('Lock in and draw batch 1')
  const check = holdAccessCheck()
  await act(async () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Draw now' })))
  expect(screen.queryByText('No such event.')).toBeNull() // nothing flashes up while access is checked
  await check.release()
  await screen.findByRole('heading', { name: 'You’re no longer on Spring Fair' })
  expect(actionButtons()).toHaveLength(0)
})

test('a lock-in refused while the event still opens shows why, and the console stays', async () => {
  const notFound = { status: 404, body: { error: { code: 'not_found', message: 'no such round' } } }
  const { calls } = removableConsole({ 'POST /events/e1/rounds/1/batches': notFound }, () => ROUND)
  await open()
  await vi.waitFor(() =>
    expect(screen.getByRole('button', { name: 'Lock in and draw batch 1' })).toHaveProperty('disabled', false),
  )
  await press('Lock in and draw batch 1')
  await act(async () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Draw now' })))
  await screen.findByText('No such round.')
  await vi.waitFor(() => expect(calls.filter((c) => c.path === '/events/e1' && c.method === 'GET')).toHaveLength(2))
  expect(screen.getByRole('button', { name: 'Lock in and draw batch 1' })).toBeDefined()
  expect(screen.queryByRole('heading', { name: /no longer on/ })).toBeNull()
})

test('a void refused because the operator was removed shows the removed state', async () => {
  const { remove } = removableConsole({ 'POST /events/e1/rounds/1/batches/1/void': NOT_FOUND })
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  await press('Void batch 1')
  const dialog = screen.getByRole('dialog', { name: 'Void batch 1? It will be set aside' })
  fireEvent.click(within(dialog).getByLabelText('Wrong round settings'))
  remove()
  const check = holdAccessCheck()
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Void batch 1' })))
  expect(within(dialog).queryByText('No such event.')).toBeNull()
  await check.release()
  await screen.findByRole('heading', { name: 'You’re no longer on Spring Fair' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('a redraw refused because the operator was removed shows the removed state', async () => {
  const { remove } = removableConsole({ 'POST /events/e1/rounds/1/batches/1/redraws': NOT_FOUND }, () => ({
    ...ROUND,
    drawn: 3,
    batches: [REVEALED],
  }))
  await open()
  await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  await press('Redraw Booth 12, GB-0088')
  const dialog = screen.getByRole('dialog', { name: 'Redraw a winner' })
  fireEvent.click(within(dialog).getByLabelText('Not there when called'))
  remove()
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Redraw GB-0088' })))
  await screen.findByRole('heading', { name: 'You’re no longer on Spring Fair' })
})

test('a stream refused because the session ended goes to sign-in, not the removed state', async () => {
  let ended = false
  const signedOut = { status: 401, body: { error: { code: 'unauthenticated', message: 'sign in' } } }
  consoleApi(() => ({ ...ROUND, batches: [batch()] }), {
    'GET /events/e1': () => (ended ? signedOut : ok(EVENT)),
    'GET /me': () => (ended ? signedOut : ok({ id: 'a1', email: 'jo@example.com' })),
  })
  const router = await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  await streamOpened()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    ended = true
    act(() => stream().drop(true))
    await act(() => vi.advanceTimersByTimeAsync(3100))
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'))
    expect(screen.queryByRole('heading', { name: /no longer on/ })).toBeNull()
    expect(FakeEventSource.instances).toHaveLength(1)
  } finally {
    vi.useRealTimers()
  }
})

test('void isn’t offered once the random number is due', async () => {
  consoleApi(() => ({ ...ROUND, batches: [batch({ reveal_at: inSeconds(-1) })] }))
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  expect(screen.queryByRole('button', { name: /Void/ })).toBeNull()
})

test('while the projector is partway through a batch, Next there moves it on', async () => {
  consoleApi(() => ({ ...ROUND, drawn: 3, batches: [REVEALED] }))
  const presenter = new BroadcastChannel(channelName('e1'))
  const heard: PresenterMessage[] = []
  const status = (shown: number) =>
    ({ type: 'status', online: true, showing: { round: 1, batch: 1, shown, total: 3 }, more: shown < 3, past: [] }) satisfies PresenterMessage
  presenter.onmessage = ({ data }: MessageEvent<PresenterMessage>) => {
    heard.push(data)
    if (data.type === 'ping') presenter.postMessage(status(1))
  }
  try {
    await open()
    await screen.findByText('On the projector: 1 of 3 winners shown.')
    // A window that appears learns the reveal modes picked here (none yet).
    await vi.waitFor(() => expect(heard).toContainEqual({ type: 'reveal-modes', modes: {} }))
    await vi.waitFor(() => expect(heard).toContainEqual({ type: 'projector-theme', theme: 'dark' }))
    await press('Next on projector')
    await vi.waitFor(() => expect(heard).toContainEqual({ type: 'next' }))
    presenter.postMessage({ ...status(3), more: false })
    await screen.findByText('On the projector: all 3 winners shown.')
    expect(screen.queryByRole('button', { name: 'Next on projector' })).toBeNull()

    // News on the console's stream nudges the window to look now.
    await streamOpened()
    act(() => stream().send(9, 'draw.commit', { event: { round: 1, batch: 2 } }))
    await vi.waitFor(() => expect(heard).toContainEqual({ type: 'nudge' }))
  } finally {
    presenter.close()
  }
})

test('a batch whose random number never came is locked in again, naming the batch', async () => {
  const waiting = batch({ reveal_at: inSeconds(-1) })
  const setAside = batch({ status: 'VOIDED', void_reason: 'BeaconUnavailable', reveal_at: inSeconds(-120) })
  let state: RoundState = { ...ROUND, batches: [waiting] }
  const calls = consoleApi(() => state, {
    'POST /events/e1/rounds/1/batches': () => {
      state = { ...ROUND, batches: [batch({ commitment_hash: 'ef'.repeat(32) })] }
      return { status: 201, body: batch() }
    },
  })
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  await streamOpened()
  state = { ...ROUND, batches: [setAside] }
  await act(async () => stream().send(8, 'draw.void', { event: { type: 'void', round: 1, batch: 1 } }))
  await screen.findByText(/That lock-in was set aside with nothing revealed, and Batch 1 is locked in again/)
  const draws = calls.filter((c) => c.method === 'POST' && c.path === '/events/e1/rounds/1/batches')
  expect(draws).toHaveLength(1)
  expect(draws[0].body).toEqual({ batch: 1 })
  expect(screen.getByText(/Batch 1 · locked in again/)).toBeDefined()
  expect(screen.getByRole('heading', { name: 'Locked in · waiting for public random number #12,483,281' })).toBeDefined()
})

test('an old late-number void found on opening the console is not locked in again by itself', async () => {
  const setAside = batch({ status: 'VOIDED', void_reason: 'BeaconUnavailable', reveal_at: inSeconds(-3600) })
  const calls = consoleApi(() => ({ ...ROUND, batches: [setAside] }))
  await open()
  await screen.findByRole('button', { name: 'Lock in and draw batch 1' })
  expect(calls.some((c) => c.method === 'POST')).toBe(false)
})

test('a draw another screen beat shows that batch, not an error', async () => {
  let state: RoundState = { ...ROUND, batches: [REVEALED], drawn: 3, winners: 6 }
  const calls = consoleApi(() => state, {
    'POST /events/e1/rounds/1/batches': () => {
      state = { ...state, batches: [REVEALED, batch({ batch: 2 })] }
      return { status: 409, body: { error: { code: 'batch_already_drawn', message: 'another screen drew meanwhile' } } }
    },
  })
  await open()
  await screen.findByRole('button', { name: 'Lock in and draw batch 2' })
  await press('Lock in and draw batch 2')
  await press('Draw now')
  await screen.findByRole('button', { name: 'Drawing batch 2…' })
  expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ batch: 2 })
  expect(screen.queryByRole('alert')).toBeNull()
})

test('a round says how many entries can win, and a drawn winner shows name then ID', async () => {
  consoleApi(() => ({ ...ROUND, winners: 6, drawn: 3, batches: [REVEALED] }))
  await open()
  await screen.findByText('3 winners per batch · 2 batches · earlier winners left out · 409 entries can win')
  const result = await screen.findByRole('region', { name: 'Batch 1 · drawn' })
  const first = within(result).getAllByRole('listitem')[0]
  expect(first.textContent).toBe('Booth 12GB-0088Redraw…')
})

test('after redraws leave too few entries for the next batch, the lock-in is off and says why', async () => {
  const redrawn = { ...REVEALED, replacements: [{ entry: WINNERS[1], replaced_by: { id: 'GB-0402', label: 'Lou' }, reason: 'Not here' }] }
  const calls = consoleApi(() => ({ ...ROUND, winners: 6, drawn: 3, eligible: 2, batches: [redrawn] }))
  await open()

  const lockIn = await screen.findByRole('button', { name: 'Lock in and draw batch 2' })

  expect((lockIn as HTMLButtonElement).disabled).toBe(true)
  // The reason describes the button, and sits beside it (in the foot bar with it on a phone).
  const reason = document.getElementById(lockIn.getAttribute('aria-describedby') ?? '')
  expect(reason?.textContent).toBe(
    'Round 1 has too few entries left to draw: only 2 can win, and the next batch needs 3. Void batch 1 to put its entries back.',
  )
  expect(lockIn.closest('.draw-card__primary')?.contains(reason ?? null)).toBe(true)
  expect(calls.some((c) => c.method === 'POST')).toBe(false)
})

test('a round too large for its pool, from before the lock checked rounds, is edited before its first batch', async () => {
  const calls = consoleApi(() => ({ ...ROUND, winners: 410, batch_size: 10 }))
  await open()

  const lockIn = await screen.findByRole('button', { name: 'Lock in and draw batch 1' })
  await vi.waitFor(() => expect(screen.queryByText('Running the pre-draw check below…')).toBeNull(), { timeout: 3000 })

  expect((lockIn as HTMLButtonElement).disabled).toBe(true)
  const reason = document.getElementById(lockIn.getAttribute('aria-describedby') ?? '')
  expect(reason?.textContent).toBe('Round 1 · Door prizes asks for 410 winners, but the list has 409 entries.')
  const primary = lockIn.closest('.draw-card__primary') as HTMLElement
  expect(primary.contains(reason)).toBe(true)
  await act(async () => fireEvent.click(within(primary).getByRole('button', { name: 'Edit round 1' })))
  expect(screen.getByRole('dialog', { name: 'Edit round 1' })).toBeDefined()
  expect(calls.some((c) => c.method === 'POST')).toBe(false)
})

test('a draw refused with the engine’s raw text shows no error code', async () => {
  consoleApi(() => ({ ...ROUND, winners: 6, drawn: 3, eligible: 406, batches: [REVEALED] }), {
    'POST /events/e1/rounds/1/batches': {
      status: 409,
      body: {
        error: {
          code: 'draw_rule',
          message: 'event 2: POOL_TOO_SMALL: POOL_TOO_SMALL: 2 eligible entries for a batch of 3',
          details: { rule: 'POOL_TOO_SMALL' },
        },
      },
    },
  })
  await open()
  await screen.findByRole('button', { name: 'Lock in and draw batch 2' })
  await press('Lock in and draw batch 2')
  await press('Draw now')

  const alert = await screen.findByRole('alert')

  expect(alert.textContent).toBe('The draw can’t go ahead as things stand. Reload to see the latest.')
  expect(document.body.textContent).not.toContain('POOL_TOO_SMALL')
})

test('“Not yet” closes the confirm without drawing', async () => {
  const calls = consoleApi(() => ({ ...ROUND, winners: 6, drawn: 3, eligible: 406, batches: [REVEALED] }))
  await open()
  await screen.findByRole('button', { name: 'Lock in and draw batch 2' })
  await press('Lock in and draw batch 2')
  const confirm = screen.getByRole('dialog', { name: 'Draw batch 2 of round 1?' })
  expect(within(confirm).getByText('From 406 entries: this round’s 3 winners are left out')).toBeDefined()
  await act(async () => fireEvent.click(within(confirm).getByRole('button', { name: 'Not yet' })))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(calls.some((c) => c.method === 'POST')).toBe(false)
})

test('a batch voided and locked in again: both rows stay, the second says so, and the void’s number wasn’t used', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    const voided = batch({ status: 'VOIDED', void_reason: 'Wrong table', commitment_hash: 'aa'.repeat(32) })
    const again = { ...REVEALED, beacon_round: 12483300 }
    consoleApi(() => ({ ...ROUND, drawn: 3, batches: [voided, again] }))
    await open()
    await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
    const rows = within(screen.getByRole('region', { name: 'Batches' })).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toMatch(/^Batch 1 \(set aside\)/)
    expect(rows[0].textContent).toContain('drand round #12,483,281Not used')
    expect(rows[0].textContent).toContain('Wrong table, so it was set aside and locked in again. No winners were shown.')
    expect(within(rows[0]).getByText('Set aside')).toBeDefined()
    // No winners file: a dash the phone's stacked row (console.css) can hide, as it has no heading.
    expect(rows[0].querySelector('.batches__file > .batches__nofile')?.textContent).toBe('–')
    expect(rows[1].textContent).toMatch(/^Batch 1 \(locked in again\)/)
    expect(rows[1].textContent).toContain('12,483,300')
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/same key/)
  } finally {
    errors.mockRestore()
  }
})

test('a redraw of a redraw shows the whole chain in the batch table', async () => {
  const lou = { id: 'GB-0402', label: 'Lou' }
  const max = { id: 'GB-0777', label: 'Max' }
  const twice = {
    ...REVEALED,
    winners: [WINNERS[0], max, WINNERS[2]],
    replacements: [
      { entry: WINNERS[1], replaced_by: lou, reason: 'Not here' },
      { entry: lou, replaced_by: max, reason: 'Left early' },
    ],
  }
  consoleApi(() => ({ ...ROUND, drawn: 3, batches: [twice] }))
  await open()
  const table = await screen.findByRole('region', { name: 'Batches' })
  expect(within(table).getAllByRole('row')[1].textContent).toContain(
    'GB-0251 redrawn, replaced by →GB-0402 redrawn, replaced by →GB-0777',
  )
  expect(within(table).getByText('2 redraws')).toBeDefined()
})

test('the result says how many reserves are left, and with none, Redraw is off and says why', async () => {
  const commitment = { poolSize: 409, batchSize: 3, alternates: 1 }
  let state: RoundState = { ...ROUND, winners: 6, drawn: 3, batches: [{ ...REVEALED, commitment }] }
  consoleApi(() => state)
  await open()
  await screen.findByText('1 reserve left')
  expect(screen.getAllByRole('button', { name: /^Redraw / })).toHaveLength(3)

  state = {
    ...state,
    batches: [{ ...REVEALED, commitment, replacements: [{ entry: WINNERS[1], replaced_by: { id: 'GB-0402', label: 'Lou' }, reason: 'Not here' }] }],
  }
  await streamOpened()
  await act(async () => stream().send(8, 'draw.redraw', { event: { type: 'redraw', round: 1, batch: 1 } }))
  await screen.findByText('No reserves left')
  expect(screen.queryByRole('button', { name: /^Redraw / })).toBeNull()
  expect(screen.getByText(/Batch 1 has no reserves left, so no one can be redrawn. Void it to draw it again./)).toBeDefined()
  expect(screen.getByRole('button', { name: 'Void batch 1' })).toBeDefined()
})

test('the presenter row clears once the window opens, and the random number check gives a time, not “seconds ago”', async () => {
  consoleApi(() => ROUND)
  await open()
  await screen.findByText('The presenter window isn’t open yet', undefined, { timeout: 3000 })
  expect(screen.getByText(/^The public random number service answered at \d\d:\d\d:\d\d\.$/)).toBeDefined()
  const presenter = new BroadcastChannel(channelName('e1'))
  try {
    presenter.postMessage({ type: 'status', online: true, showing: null, more: false, past: [] } satisfies PresenterMessage)
    await screen.findByText('The presenter window is open')
    presenter.postMessage({ type: 'closed' } satisfies PresenterMessage)
    await screen.findByText('The presenter window isn’t open yet')
  } finally {
    presenter.close()
  }
})

test('at the plan’s round limit, Add round explains, for owner and operator alike, and offers no form or checkout', async () => {
  for (const role of ['owner', 'operator']) {
    const free = { ...EVENT, role, plan: 'FREE', limits: { ...EVENT.limits, rounds: 1 } }
    consoleApi(() => ROUND, { 'GET /events/e1': ok(free) })
    await open()
    await screen.findByText('Free covers up to 1 rounds.')
    await press('Add round')
    const dialog = screen.getByRole('dialog', { name: 'Add a round' })
    expect(
      within(dialog).getByText('Free covers up to 1 rounds, and an event’s plan can’t change once its list is locked in.'),
    ).toBeDefined()
    expect(within(dialog).queryByRole('button', { name: /Buy|Save/ })).toBeNull()
    cleanup()
  }
})

test('a batch locked in elsewhere brings its round up, and a batch the projector has gone past says it was shown', async () => {
  const round2: RoundState = { ...ROUND, number: 2, prize: 'Grand prize', winners: 1, batch_size: 1 }
  let second = round2
  consoleApi(() => ({ ...ROUND, drawn: 3, batches: [REVEALED] }), {
    'GET /events/e1/rounds': () => ok([{ ...ROUND, drawn: 3, batches: [REVEALED] }, second]),
    'GET /events/e1/rounds/2': () => ok(second),
  })
  const presenter = new BroadcastChannel(channelName('e1'))
  presenter.onmessage = ({ data }: MessageEvent<PresenterMessage>) => {
    if (data.type === 'ping') presenter.postMessage({ type: 'status', online: true, showing: null, more: false, past: ['1/1'] } satisfies PresenterMessage)
  }
  try {
    await open()
    // Round 2 is next, so it's up; the operator looks back at round 1.
    await screen.findByRole('heading', { name: 'Round 2 · Grand prize', level: 1 })
    await press(/^Round 1 · Door prizes/)
    await screen.findByText('Shown on the projector.')
    expect(screen.getByRole('button', { name: 'Next: Round 2 · Grand prize' })).toBeDefined()

    // The presenter's bar starts round 2: the console follows.
    second = { ...round2, batches: [batch({ round: 2, batch: 1, batch_size: 1 })] }
    await streamOpened()
    await act(async () => stream().send(8, 'draw.commit', { event: { type: 'commit', round: 2, batch: 1 } }))
    await screen.findByRole('heading', { name: 'Round 2 · Grand prize', level: 1 })
    await screen.findByRole('button', { name: 'Drawing batch 1…' })
  } finally {
    presenter.close()
  }
})

test('with live view off, the console says the projector holds the winners until the round is complete', async () => {
  consoleApi(() => ({ ...ROUND, live_view: false, winners: 6, drawn: 3, batches: [REVEALED] }))
  const presenter = new BroadcastChannel(channelName('e1'))
  presenter.onmessage = ({ data }: MessageEvent<PresenterMessage>) => {
    if (data.type === 'ping') presenter.postMessage({ type: 'status', online: true, showing: null, more: false, past: [] } satisfies PresenterMessage)
  }
  try {
    await open()
    await screen.findByText('Live view is off for this round: the projector holds the winners until round 1 is complete.')
  } finally {
    presenter.close()
  }
})

test('focus moves to the status heading on lock-in and on reveal, so keyboard users keep their place', async () => {
  let state = ROUND
  consoleApi(() => state, {
    'POST /events/e1/rounds/1/batches': () => {
      state = { ...ROUND, batches: [batch()] }
      return { status: 201, body: batch() }
    },
  })
  await open()
  const lock = await screen.findByRole('button', { name: 'Lock in and draw batch 1' })
  await vi.waitFor(() => expect(lock).toHaveProperty('disabled', false), { timeout: 3000 })
  lock.focus()
  await press('Lock in and draw batch 1')
  await press('Draw now')
  const waiting = await screen.findByRole('heading', { name: 'Locked in · waiting for public random number #12,483,281' })
  await vi.waitFor(() => expect(document.activeElement).toBe(waiting))
  expect(waiting.getAttribute('tabindex')).toBe('-1')

  state = { ...ROUND, drawn: 3, batches: [REVEALED] }
  await act(async () => stream().send(8, 'draw.reveal', { event: { type: 'reveal', round: 1, batch: 1 } }))
  const drawn = await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  await vi.waitFor(() => expect(document.activeElement).toBe(drawn))
})

test('focus stays where it is when the batch moves on while the operator is elsewhere', async () => {
  let state: RoundState = { ...ROUND, batches: [batch()] }
  consoleApi(() => state)
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  const roundButton = screen.getByRole('button', { name: /^Round 1 · Door prizes/ })
  roundButton.focus()
  await streamOpened()
  state = { ...ROUND, drawn: 3, batches: [REVEALED] }
  await act(async () => stream().send(8, 'draw.reveal', { event: { type: 'reveal', round: 1, batch: 1 } }))
  await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  expect(document.activeElement).toBe(roundButton)
})

test('the winners lift into their rows in locked-in order, and a batch drawn before the console opened is shown at once', async () => {
  let state: RoundState = { ...ROUND, batches: [batch()] }
  consoleApi(() => state)
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  await streamOpened()
  expect(screen.getByText('409 in the bowl')).toBeDefined()
  state = { ...ROUND, drawn: 3, eligible: 406, batches: [REVEALED] }
  await act(async () => stream().send(8, 'draw.reveal', { event: { type: 'reveal', round: 1, batch: 1 } }))
  const result = await screen.findByRole('region', { name: 'Batch 1 · drawn' })
  const rows = () => within(result).getAllByRole('listitem').map((row) => row.classList.contains('winner-row--landed'))
  // Every row starts as an empty slot; the balls land one by one, first winner first, and each
  // leaves the bowl's count as it lands, as on the projector.
  expect(rows()).toEqual([false, false, false])
  expect(screen.getByText('409 in the bowl')).toBeDefined()
  await vi.waitFor(() => expect(rows()).toEqual([true, false, false]), { timeout: 3000 })
  expect(screen.getByText('408 in the bowl')).toBeDefined()
  expect(screen.getByText('1 winner left out')).toBeDefined()
  await vi.waitFor(() => expect(rows()).toEqual([true, true, true]), { timeout: 3000 })
  expect(screen.getByText('406 in the bowl')).toBeDefined()
  expect(screen.getByText('3 winners left out')).toBeDefined()
  cleanup()

  consoleApi(() => ({ ...ROUND, drawn: 3, batches: [REVEALED] }))
  await open()
  const opened = await screen.findByRole('region', { name: 'Batch 1 · drawn' })
  await vi.waitFor(() =>
    expect(within(opened).getAllByRole('listitem').every((row) => row.classList.contains('winner-row--landed'))).toBe(true),
  )
})

test('a redraw’s reason can be a preset with details, and Other needs words', async () => {
  const calls = consoleApi(() => ({ ...ROUND, winners: 6, drawn: 3, batches: [REVEALED] }), {
    'POST /events/e1/rounds/1/batches/1/redraws': () => ok({ ...ROUND, winners: 6, drawn: 3, batches: [REVEALED] }),
  })
  await open()
  await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  await press('Redraw Front desk, GB-0399')
  const dialog = screen.getByRole('dialog', { name: 'Redraw a winner' })
  const presets = within(dialog).getByRole('group', { name: 'Reason (required)' })
  expect(within(presets).getAllByRole('radio').map((radio) => radio.parentElement?.textContent)).toEqual([
    'Not there when called',
    'Not eligible',
    'Asked to withdraw',
    'Other',
  ])
  expect(within(dialog).getByText('Don’t name anyone: the reason is public.')).toBeDefined()
  fireEvent.click(within(dialog).getByLabelText('Other'))
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Redraw GB-0399' })))
  expect(within(dialog).getByText('Say why, in a few words. It goes on the public record.')).toBeDefined()
  expect(calls.some((c) => c.path.endsWith('/redraws'))).toBe(false)

  fireEvent.click(within(dialog).getByLabelText('Not there when called'))
  fireEvent.change(within(dialog).getByLabelText('Details (optional)'), { target: { value: 'Called three times' } })
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Redraw GB-0399' })))
  expect(calls.find((c) => c.path.endsWith('/redraws'))?.body).toEqual({
    entry_id: 'GB-0399',
    reason: 'Not there when called: Called three times',
  })
})

test('a void’s reason can be a preset alone', async () => {
  const drawing: RoundState = { ...ROUND, batches: [batch()] }
  const calls = consoleApi(() => drawing, {
    'POST /events/e1/rounds/1/batches/1/void': () =>
      ok({ ...drawing, batches: [batch({ status: 'VOIDED', void_reason: 'Wrong round settings' })] }),
  })
  await open()
  await screen.findByRole('button', { name: 'Drawing batch 1…' })
  await press('Void batch 1')
  const dialog = screen.getByRole('dialog', { name: 'Void batch 1? It will be set aside' })
  fireEvent.click(within(dialog).getByLabelText('Wrong round settings'))
  await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Void batch 1' })))
  expect(calls.find((c) => c.path.endsWith('/void'))?.body).toEqual({ reason: 'Wrong round settings' })
})

test('the sidebar shows each round’s batches as pips, with words beside them', async () => {
  const round2: RoundState = { ...ROUND, number: 2, prize: 'Grand prize', winners: 1, batch_size: 1 }
  const voided = batch({ status: 'VOIDED', void_reason: 'Wrong table', commitment_hash: 'aa'.repeat(32) })
  consoleApi(() => ({ ...ROUND, winners: 9, drawn: 3, batches: [voided, REVEALED] }), {
    'GET /events/e1/rounds': () => ok([{ ...ROUND, winners: 9, drawn: 3, batches: [voided, REVEALED] }, round2]),
    'GET /events/e1/rounds/2': () => ok(round2),
  })
  await open()
  const first = await screen.findByRole('button', { name: /^Round 1 · Door prizes/ })
  expect(first.textContent).toContain('Batch 1 of 3 · drawn · 1 set aside')
  expect([...first.querySelectorAll('.pip')].map((pip) => pip.className)).toEqual(['pip pip--drawn', 'pip pip--now', 'pip pip--next'])
  const second = screen.getByRole('button', { name: /^Round 2 · Grand prize/ })
  expect(second.textContent).toContain('Not started')
  expect([...second.querySelectorAll('.pip')].map((pip) => pip.className)).toEqual(['pip pip--next'])
})

test('the bowl says who is in it, and the batches table lists the batches still to draw', async () => {
  consoleApi(() => ({ ...ROUND, winners: 9, drawn: 3, eligible: 405, batches: [{ ...REVEALED, replacements: [{ entry: { id: 'GB-0007', label: '' }, replaced_by: WINNERS[1], reason: 'Not here' }] }] }))
  await open()
  await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  expect(screen.getByText('405 in the bowl')).toBeDefined()
  expect(screen.getByText('3 winners and 1 redrawn entry left out')).toBeDefined()
  const rows = within(screen.getByRole('region', { name: 'Batches' })).getAllByRole('row').slice(1)
  expect(rows.map((row) => (row as HTMLTableRowElement).cells[0].textContent)).toEqual(['Batch 1', 'Batch 2', 'Batch 3'])
  expect(within(rows[1]).getByText('Not drawn yet')).toBeDefined()
  expect(within(rows[2]).getByText('Not drawn yet')).toBeDefined()
})

test('before the first batch, the whole list is in the bowl and nothing names the random number', async () => {
  consoleApi(() => ROUND)
  await open()
  await screen.findByRole('heading', { name: 'Ready to draw batch 1' })
  expect(screen.getByText('409 in the bowl')).toBeDefined()
  expect(screen.getByText('Next: Batch 1 · 3 winners · not locked in yet')).toBeDefined()
  expect(screen.getByText('The bowl only shows the winners. They come from a public random number drawn after lock-in.')).toBeDefined()
  expect(screen.queryByText(/#12,483,281/)).toBeNull()
  expect(screen.getByText('3, for redraws')).toBeDefined() // reserves per batch
})

/** A narrow screen (the console's 860 px breakpoint), where the top bar has no room for its actions. */
function narrowScreen() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(max-width: 860px)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

test('on a narrow screen, the plan (without its limit) and the presenter control head the page, not the top bar', async () => {
  narrowScreen()
  consoleApi(() => ({ ...ROUND, drawn: 3, batches: [REVEALED] }))
  await open()
  await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  const topbar = document.querySelector('.topbar')!
  expect(within(topbar as HTMLElement).queryByRole('button', { name: 'Open presenter window' })).toBeNull()
  expect(within(topbar as HTMLElement).queryByText('Event Pass · up to 3,000')).toBeNull()
  const bar = document.querySelector('.console__bar') as HTMLElement
  expect(within(bar).getByRole('button', { name: 'Open presenter window' })).toBeDefined()
  expect(within(bar).getByText('Event Pass')).toBeDefined()
  expect(within(bar).queryByText('Event Pass · up to 3,000')).toBeNull()
})

test('on a narrow screen, a lock-in scrolls the draw card into view above the foot bar', async () => {
  narrowScreen()
  const scrolled = vi.fn()
  // jsdom has no scrollIntoView: lend it one for this test.
  Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scrolled, configurable: true })
  onTestFinished(() => void Reflect.deleteProperty(Element.prototype, 'scrollIntoView'))
  let state: RoundState = { ...ROUND, winners: 6, drawn: 3, batches: [REVEALED] }
  consoleApi(() => state)
  await open()
  await screen.findByRole('heading', { name: 'Batch 1 · drawn' })
  await streamOpened()
  expect(scrolled).not.toHaveBeenCalled() // opening the page moves nothing
  state = { ...state, batches: [REVEALED, batch({ batch: 2, commitment_hash: 'ef'.repeat(32) })] }
  await act(async () => stream().send(8, 'draw.commit', { event: { type: 'commit', round: 1, batch: 2 } }))
  await screen.findByRole('button', { name: 'Drawing batch 2…' })
  expect(scrolled).toHaveBeenCalledWith(expect.objectContaining({ block: 'start' }))
  expect(scrolled.mock.contexts.at(-1)).toBe(document.querySelector('.draw-card'))
})

test('once the presenter window answers, the console says the projector is connected and can bring it to front', async () => {
  consoleApi(() => ({ ...ROUND, drawn: 3, batches: [REVEALED] }))
  const focus = vi.fn()
  const opened = vi.spyOn(window, 'open').mockReturnValue({ location: { href: 'http://localhost/events/e1/present' }, focus } as unknown as Window)
  const presenter = new BroadcastChannel(channelName('e1'))
  presenter.onmessage = ({ data }: MessageEvent<PresenterMessage>) => {
    if (data.type === 'ping') presenter.postMessage({ type: 'status', online: true, showing: null, more: false, past: [] } satisfies PresenterMessage)
  }
  try {
    await open()
    await screen.findByText('Projector connected')
    expect(screen.queryByRole('button', { name: 'Open presenter window' })).toBeNull()
    await press('Bring to front')
    // An empty address finds the open window by name without reloading it.
    expect(opened).toHaveBeenCalledWith('', 'glassbowl-presenter-e1', 'popup')
    expect(focus).toHaveBeenCalled()
  } finally {
    presenter.close()
  }
})
