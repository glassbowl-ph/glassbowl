// @vitest-environment node
import { describe, expect, test } from 'vitest'

import type { PublicResult } from '../public/publicApi'
import raw from '../../../vectors/bundles/real.json?raw'
import { resultsOf } from './fixtures/results'
import { ROUNDS_IN_FLIGHT } from './beacons'
import { testEngine } from './testing/engine'
import { type Bundle, type Options, type Progress, verifyBundle } from './verify'

/** The page's half of the check, around the WebAssembly core: fetching beacons for it, comparing
 * the page's own results with the record, and turning the core's verdict into the page's. What the
 * core finds in a tampered bundle is pinned by the shared cases (``cases.test.ts``) and the core's
 * own tests.
 *
 * A real bundle, shared with glassbowl-verify (``vectors/bundles``): an event drawn against
 * drand quicknet itself (round 1 drawn; round 2 batch 1 redrawn; batch 2 revealed, voided by the
 * owner and locked in again). */
const fresh = () => JSON.parse(raw) as Bundle

/** ``hex`` with its last bit flipped. */
const flip = (hex: string) => hex.slice(0, -1) + (Number.parseInt(hex.at(-1)!, 16) ^ 1).toString(16)

/** drand's relays, answering with what drand published: the beacons in the real bundle. */
function relays(bundle = fresh(), { down = false, forged = false } = {}) {
  const asked: string[] = []
  const fetcher = (async (url: string) => {
    asked.push(url)
    if (down) throw new TypeError('offline')
    const round = Number(url.split('/').at(-1))
    const beacon = bundle.batches.find((b) => b.beacon?.round === round)?.beacon
    if (!beacon) return new Response('', { status: 404 })
    const signature = forged ? flip(beacon.signature) : beacon.signature
    return new Response(JSON.stringify({ round, signature, randomness: beacon.randomness }))
  }) as typeof fetch
  return { fetcher, asked }
}

const bytesOf = (bundle: unknown) => new TextEncoder().encode(JSON.stringify(bundle))

/** Each check starts with no beacons known, as a fresh page does. */
const run = (bundle: Bundle, fetcher: typeof fetch, published?: readonly (PublicResult | undefined)[], options: Options = {}) =>
  verifyBundle(testEngine, fresh().event, bytesOf(bundle), { fetch: fetcher, published, beacons: new testEngine.Beacons(), ...options })

const draws = (bundle: Bundle) => bundle.audit.filter((r) => r.type.startsWith('draw.'))

test('a real bundle checks out, with every random number fetched from drand', async () => {
  const { fetcher, asked } = relays()
  const verdict = await run(fresh(), fetcher)
  expect(verdict.problem).toBeNull()
  expect(verdict.ok).toBe(true)
  expect(verdict.beacons).toBe('drand')
  expect(verdict.batches.map((b) => `${b.round}/${b.batch} ${b.state}`)).toEqual([
    '1/1 checked',
    '2/1 checked',
    '2/2 checked',
    '2/2 checked',
  ])
  expect(asked.every((url) => url.includes('/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/'))).toBe(true)
})

test('with drand out of reach, the signatures in the bundle are checked instead', async () => {
  const bundle = fresh()
  const verdict = await run(bundle, relays(bundle, { down: true }).fetcher)
  expect(verdict.ok).toBe(true)
  expect(verdict.beacons).toBe('bundle')
})

test('a relay can withhold a beacon but not forge one', async () => {
  const verdict = await run(fresh(), relays(fresh(), { forged: true }).fetcher)
  expect(verdict.ok).toBe(true) // the forged answers are ignored; the bundle's signatures are drand's
})

describe('one entry altered', () => {
  test('its fingerprint no longer matches', async () => {
    const bundle = fresh()
    bundle.entries!.list[4]!.privateHash = 'f'.repeat(64)
    const verdict = await run(bundle, relays().fetcher)
    expect(verdict.ok).toBe(false)
    expect(verdict.problem).toBe('Entry E-0005 doesn’t match its fingerprint.')
    expect(verdict.batches.every((b) => b.state === 'unchecked')).toBe(true)
  })

})

test('the results this page shows must be the bundle’s', async () => {
  const bundle = fresh()
  const published = resultsOf(bundle)
  expect((await run(bundle, relays().fetcher, published)).ok).toBe(true)
  published[3] = { ...published[3]!, winners: ['E-0001', ...published[3]!.winners.slice(1)] }
  const verdict = await run(fresh(), relays().fetcher, published)
  expect(verdict.problem).toMatch(/^Round 2 · Batch 2: this page shows E-0001, .*, but the record’s draw gives /)
  expect(verdict.code).toBe('PAGE_RESULTS_MISMATCH')
  expect(verdict.difference).toMatchObject({ label: '1st winner of the batch', published: 'E-0001' })
  expect(verdict.batches.map((b) => b.state)).toEqual(['checked', 'checked', 'checked', 'mismatch'])
})

test('the page’s results are compared only up to the core’s first finding', async () => {
  const bundle = fresh()
  bundle.batches[0]!.beacon!.signature = flip(bundle.batches[0]!.beacon!.signature)
  const published = resultsOf(fresh())
  published[1] = { ...published[1]!, commitmentHash: 'f'.repeat(64) }
  const verdict = await run(bundle, relays(fresh()).fetcher, published)
  expect(verdict.code).toBe('BEACON_SIGNATURE_NOT_DRANDS')
  expect(verdict.at).toBe(0)
})

test('a page difference in an earlier batch comes before the core’s finding in a later one', async () => {
  const bundle = fresh()
  bundle.batches[3]!.beacon!.signature = flip(bundle.batches[3]!.beacon!.signature)
  const published = resultsOf(fresh())
  published[1] = { ...published[1]!, commitmentHash: 'f'.repeat(64) }
  const verdict = await run(bundle, relays(fresh()).fetcher, published)
  expect(verdict.code).toBe('PAGE_RESULTS_MISMATCH')
  expect(verdict.at).toBe(1)
  expect(verdict.batches.map((b) => b.state)).toEqual(['checked', 'mismatch', 'unchecked', 'unchecked'])
})

/** The bundle as it stood when its last batch had been locked in but not yet revealed. */
function endingAtCommit(): Bundle {
  const bundle = fresh()
  const commit = draws(bundle).findLast((r) => r.type === 'draw.commit')!
  bundle.audit = bundle.audit.filter((r) => r.seq <= commit.seq)
  bundle.upto = commit.seq
  bundle.draws = draws(bundle).map((r) => r.payload.event)
  bundle.batches[3] = { ...bundle.batches[3]!, status: 'COMMITTED', winners: [], replacements: [], voidReason: null, beacon: null }
  return bundle
}

describe('a bundle taken during the event', () => {
  test('ending at a batch locked in but not yet drawn checks out', async () => {
    const bundle = endingAtCommit()
    const verdict = await run(bundle, relays(fresh()).fetcher)
    expect(verdict.problem).toBeNull()
    expect(verdict.summary).toMatchObject({ batches: 4, beacons: 3 })
    expect(verdict.upto).toBe(bundle.upto)
    expect(verdict.head).toBe(bundle.audit.at(-1)!.hash)
  })

  test('a page ahead of the bundle isn’t a mismatch: only the commitment is compared', async () => {
    const bundle = endingAtCommit()
    const verdict = await run(bundle, relays(fresh()).fetcher, resultsOf(fresh()))
    expect(verdict.ok).toBe(true)
  })

  test('a page behind the bundle isn’t a mismatch either', async () => {
    const page: (PublicResult | undefined)[] = resultsOf(endingAtCommit())
    page[1] = undefined // not loaded yet
    expect((await run(fresh(), relays().fetcher, page)).ok).toBe(true)
  })

  test('a page showing a different commitment is', async () => {
    const page = resultsOf(fresh())
    page[2] = { ...page[2]!, commitmentHash: 'f'.repeat(64) }
    const verdict = await run(fresh(), relays().fetcher, page)
    expect(verdict.problem).toBe('Round 2 · Batch 2: this page shows a different batch from the record.')
    expect(verdict.at).toBe(2)
  })
})

test('a bundle for another event is refused, however sound', async () => {
  const verdict = await verifyBundle(testEngine, '6b0d5f7e-0000-4000-8000-000000000000', bytesOf(fresh()), { fetch: relays().fetcher })
  expect(verdict.problem).toBe('This record is for a different event from the one at this address.')
  expect(verdict.code).toBe('WRONG_EVENT')
  expect(verdict.batches.every((b) => b.state === 'unchecked')).toBe(true)
})

describe('where the random numbers come from', () => {
  test('a relay answering with another round is not believed', async () => {
    const bundle = fresh()
    const rounds = bundle.batches.flatMap((b) => (b.beacon ? [b.beacon] : []))
    const fetcher = (async (url: string) => {
      const round = Number(url.split('/').at(-1))
      const other = rounds.find((b) => b.round !== round)!
      return new Response(JSON.stringify(other))
    }) as typeof fetch
    const verdict = await run(bundle, fetcher)
    expect(verdict.ok).toBe(true)
    expect(verdict.beacons).toBe('bundle')
  })

  test('some from drand and some from the bundle', async () => {
    const bundle = fresh()
    const first = bundle.batches[0]!.beacon!
    const fetcher = (async (url: string) =>
      Number(url.split('/').at(-1)) === first.round ? new Response(JSON.stringify(first)) : new Response('', { status: 404 })) as typeof fetch
    const verdict = await run(bundle, fetcher)
    expect(verdict.ok).toBe(true)
    expect(verdict.beacons).toBe('mixed')
  })

  test('once drand is out of reach, later rounds aren’t asked for', async () => {
    const bundle = fresh()
    const { fetcher, asked } = relays(bundle, { down: true })
    const verdict = await run(bundle, fetcher)
    expect(verdict.beacons).toBe('bundle')
    const rounds = new Set(asked.map((url) => url.split('/').at(-1)))
    expect(rounds.size).toBeLessThanOrEqual(ROUNDS_IN_FLIGHT) // one window of rounds at most, never one per round after
  })
})

describe('a record that can’t be read', () => {
  test('malformed', async () => {
    const bundle = { ...fresh(), batches: null } as unknown as Bundle
    const verdict = await run(bundle, relays().fetcher)
    expect(verdict.problem).toBe('This record is incomplete or malformed: it can’t be checked.')
    expect(verdict.inconclusive).toBe(false)
    expect(verdict.batches).toEqual([])
  })

  test('not JSON at all', async () => {
    const verdict = await verifyBundle(testEngine, fresh().event, new TextEncoder().encode('<html>'), { fetch: relays().fetcher })
    expect(verdict.code).toBe('NOT_A_BUNDLE')
    expect(verdict.problem).toBe('This isn’t a record this page can read.')
  })

  test('an error in this browser is inconclusive, not a mismatch', async () => {
    const broken = new Proxy([] as (PublicResult | undefined)[], {
      get: () => {
        throw new Error('out of memory')
      },
    })
    const verdict = await run(fresh(), relays().fetcher, broken)
    expect(verdict.ok).toBe(false)
    expect(verdict.inconclusive).toBe(true)
    expect(verdict.batches.every((b) => b.state !== 'mismatch')).toBe(true)
  })
})

describe('the beacons the page keeps', () => {
  test('a second check fetches no round the first one got', async () => {
    const beacons = new testEngine.Beacons()
    const first = relays()
    expect((await run(fresh(), first.fetcher, undefined, { beacons })).beacons).toBe('drand')
    expect(first.asked.length).toBeGreaterThan(0)
    const second = relays()
    expect((await run(fresh(), second.fetcher, undefined, { beacons })).beacons).toBe('drand')
    expect(second.asked).toEqual([])
  })
})

test('progress goes audit, entries, beacons, then batch by batch', async () => {
  const steps: Progress[] = []
  await run(fresh(), relays().fetcher, undefined, { onProgress: (p) => steps.push(p) })
  const names = steps.map((p) => (p.step === 'batches' ? `batches ${p.done}/${p.total}` : p.step))
  expect(names.slice(0, 3)).toEqual(['audit', 'entries', 'beacons'])
  expect(names.slice(3)).toEqual(['batches 0/4', 'batches 1/4', 'batches 2/4', 'batches 3/4', 'batches 4/4'])
})
