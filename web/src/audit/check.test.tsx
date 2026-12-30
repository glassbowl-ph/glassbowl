import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { PublicIndex, PublicResult, PublicRound } from '../public/publicApi'
import { routerAt } from '../test/router'
import { fakeApi, ok, type Replies } from '../test/fakeApi'
import raw from '../../../vectors/bundles/real.json?raw'
import { CHAIN_HASH } from './beacons'
import { resultsOf } from './fixtures/results'
import type { Bundle } from './verify'

// The page loads the verifier over the network; here it's the same build, loaded from disk.
vi.mock('./engine', async (original) => ({
  ...(await original<typeof import('./engine')>()),
  loadEngine: async () => (await import('./testing/engine')).testEngine,
}))

/** The page's public views, made from a real bundle as the server makes them from the log. */
function views(bundle: Bundle, change: (results: PublicResult[]) => void = () => {}): Replies {
  const id = bundle.event
  const rounds = bundle.audit
    .filter((r) => r.type === 'round.configured')
    .map((r) => r.payload as unknown as PublicRound)
  const results = resultsOf(bundle)
  change(results)
  const index: PublicIndex = {
    version: bundle.upto,
    rounds,
    batches: results.map((r) => ({ round: r.round, batch: r.batch, status: r.status, result: `/public/events/${id}/results/${r.seq}` })),
  }
  const relays = Object.fromEntries(
    bundle.batches
      .filter((b) => b.beacon)
      .map((b) => [`GET https://api.drand.sh/${CHAIN_HASH}/public/${b.beacon!.round}`, ok({ ...b.beacon })]),
  )
  return {
    'GET /health': ok({ status: 'ok' }),
    'GET /me': { status: 401, body: { error: { code: 'unauthenticated', message: 'Sign in' } } },
    [`GET /public/events/${id}`]: ok({
      name: 'Spring Fair Raffle 2027',
      date: '2027-03-14',
      timeZone: 'Europe/London',
      organiser: 'Oakfield PTA',
      entries: { count: bundle.entries!.count, poolRoot: bundle.entries!.poolRoot, frozenAt: '2027-03-14T19:02:00Z' },
    }),
    [`GET /public/events/${id}/version`]: ok({ version: bundle.upto, index: `/public/events/${id}/versions/${bundle.upto}` }),
    [`GET /public/events/${id}/versions/${bundle.upto}`]: ok(index),
    ...Object.fromEntries(results.map((r) => [`GET /public/events/${id}/results/${r.seq}`, ok(r)])),
    [`GET /public/events/${id}/bundle`]: ok(bundle),
    ...relays,
  }
}

const bundle = () => JSON.parse(raw) as Bundle

/** A round's batches, one ticket each. */
const batchesOf = (round: HTMLElement) => Array.from(round.querySelectorAll<HTMLElement>('.audit-batches > li'))

async function openAndCheck(replies: Replies) {
  fakeApi(replies)
  render(<RouterProvider router={await routerAt(`/v/${bundle().event}`)} />)
  const button = await screen.findByRole('button', { name: /Check every batch on this device/ })
  await screen.findByRole('region', { name: /Round 2/ })
  await act(async () => fireEvent.click(button))
}

beforeEach(() => vi.unstubAllGlobals())
afterEach(() => cleanup())

test('one click checks every batch, and each one is marked checked', async () => {
  const round1 = () => screen.getByRole('region', { name: /Round 1/ })
  await openAndCheck(views(bundle()))
  const heading = await screen.findByRole('heading', { name: 'Everything checks out' }, { timeout: 5000 })
  // The heading takes focus in an effect after it renders, so wait for it, not just for the heading.
  await waitFor(() => expect(document.activeElement).toBe(heading))
  expect(screen.getAllByRole('status').some((status) => status.textContent === 'Everything checks out.')).toBe(true)
  expect(screen.getByText(/All 4 batches give exactly the published winners, including the redraw and the set-aside batch\./)).toBeDefined()
  // The finished slip keeps its heading, a full bar and a line per batch, as audit.html prints it.
  expect(screen.getByRole('heading', { name: 'Checked on this device' })).toBeDefined()
  const bar = screen.getByRole('progressbar', { name: 'Batches checked' })
  expect(bar.getAttribute('aria-valuenow')).toBe(bar.getAttribute('aria-valuemax'))
  expect(screen.getByText('4 of 4 batches')).toBeDefined()
  expect(screen.getByText('The audit log is complete and unbroken')).toBeDefined()
  expect(screen.getByText(/^Round 1 · Batch 1 gives the same \d+ winners?$/)).toBeDefined()
  expect(screen.getByText(/^Round \d · Batch \d \(set aside\) matches$/)).toBeDefined()
  expect(screen.getByText(/^Round \d · Batch \d \(locked in again\) gives the same \d+ winners?$/)).toBeDefined()
  // Then the totals, each with what the check found.
  const total = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling!.textContent
  expect(total('Entry list')).toBe('matches its fingerprint')
  expect(total('Random numbers')).toBe('4, all genuine and signed')
  expect(total('Batches')).toMatch(/^4, \d+ winners, the same order$/)
  expect(total('Audit log')).toMatch(/^complete, up to record \d+$/)
  // And the head checked, to compare with a copy taken earlier.
  const head = bundle().audit.at(-1)!.hash
  expect(screen.getByText(`${head.slice(0, 4)}…${head.slice(-4)}`).getAttribute('title')).toBe(head)
  // "Checked" is the check's own result, beside the batch's status, which stays "Drawn".
  expect(within(round1()).getByText('Checked').classList).toContain('badge--verified')
  expect(within(round1()).getByText('Drawn')).toBeDefined()
  const round2 = screen.getByRole('region', { name: /Round 2/ })
  const redrawn = batchesOf(round2)[0]!
  expect(within(redrawn).getByText('Checked')).toBeDefined() // checked, redraw and all
  expect(within(redrawn).getByText('1 redraw')).toBeDefined()
  expect(screen.getByRole('figure', { name: 'Your check' })).toBeDefined() // printed as a receipt
  expect(screen.getByRole('button', { name: /Share this result/ })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: /Find your ID/ }))
  expect(document.activeElement).toBe(screen.getByLabelText('Find an ID in the list'))
})

test('a published winner that doesn’t follow from the draw is shown side by side', async () => {
  const replies = views(bundle(), (results) => {
    const last = results[3]!
    results[3] = { ...last, winners: [last.winners[0]!, last.winners[1]!, 'E-0060'] }
  })
  await openAndCheck(replies)
  expect(await screen.findByRole('heading', { name: 'Something doesn’t match' }, { timeout: 5000 })).toBeDefined()
  expect(screen.getByText('The first difference is in Round 2 · Batch 2. Everything before it matched; nothing after it was checked.')).toBeDefined()
  expect(screen.getByText('3rd winner of the batch')).toBeDefined()
  const published = screen.getByText('Published').closest('div')!
  expect(within(published).getByText('E-0060')).toBeDefined()
  const rerun = screen.getByText('Re-run here').closest('div')!
  expect(within(rerun).queryByText('E-0060')).toBeNull()
  const round2 = screen.getByRole('region', { name: /Round 2/ })
  const rows = batchesOf(round2)
  expect(within(rows[2]!).getByText('Doesn’t match')).toBeDefined()
  expect(rows[2]!.classList).toContain('audit-batch--mismatch')
  expect(within(rows[0]!).getByText('Checked')).toBeDefined() // before the difference, so it matched
  expect(within(rows[0]!).getByText('1 redraw')).toBeDefined()
  expect(screen.getByText('Show technical details')).toBeDefined()
})

test('before any check, a drawn batch is only drawn, not checked', async () => {
  fakeApi(views(bundle()))
  render(<RouterProvider router={await routerAt(`/v/${bundle().event}`)} />)
  const round1 = await screen.findByRole('region', { name: /Round 1/ })
  expect(within(round1).getByText('Drawn')).toBeDefined()
  expect(within(round1).queryByText('Checked')).toBeNull()
})

test('a browser without WebAssembly is told so, and pointed at the command-line verifier', async () => {
  vi.stubGlobal('WebAssembly', undefined)
  await openAndCheck(views(bundle()))
  expect(await screen.findByRole('heading', { name: 'This browser can’t run the check' })).toBeDefined()
  expect(screen.getByRole('link', { name: 'command-line verifier' })).toBeDefined()
})
