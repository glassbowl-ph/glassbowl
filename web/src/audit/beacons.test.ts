import { afterEach, expect, test, vi } from 'vitest'

import { type BeaconStore, CHAIN_HASH, fetchBeacons, HEDGE_AFTER_MS, RELAY_TIMEOUT_MS, RELAYS, ROUNDS_IN_FLIGHT } from './beacons'

/** A store that takes any answer reading "genuine <round>", as the core takes drand's genuine beacon. */
function store(held: number[] = []): BeaconStore & { held: Set<number> } {
  const kept = new Set(held)
  return {
    held: kept,
    accept: (round, answer) => {
      const ok = new TextDecoder().decode(answer) === `genuine ${round}`
      if (ok) kept.add(Number(round))
      return ok
    },
    has: (round) => kept.has(Number(round)),
  }
}

/** Relays answering per ``answer(relay, round)``: a string body, or null for a failed request. */
function relays(answer: (relay: string, round: number) => string | null) {
  const asked: string[] = []
  const fetcher = (async (url: string) => {
    asked.push(url)
    const [, relay, chain, , round] = new URL(url).href.match(/^https:\/\/([^/]+)\/([^/]+)\/(public)\/(\d+)$/)!
    expect(chain).toBe(CHAIN_HASH)
    const body = answer(relay!, Number(round))
    if (body === null) throw new TypeError('unreachable')
    return new Response(body)
  }) as typeof fetch
  return { fetcher, asked }
}

test('each round is kept from a relay that serves it genuinely', async () => {
  const beacons = store()
  const { fetcher } = relays((relay, round) => (relay === RELAYS[2] ? `genuine ${round}` : 'forged'))
  await fetchBeacons([10, 11], beacons, fetcher)
  expect([...beacons.held].sort()).toEqual([10, 11])
})

test('rounds already held are not fetched again', async () => {
  const beacons = store([10])
  const { fetcher, asked } = relays((_, round) => `genuine ${round}`)
  await fetchBeacons([10, 11], beacons, fetcher)
  expect(asked.every((url) => url.endsWith('/11'))).toBe(true)
})

test('once a round fails on every relay, later rounds are not asked for', async () => {
  const rounds = Array.from({ length: ROUNDS_IN_FLIGHT * 2 }, (_, i) => 100 + i)
  const beacons = store()
  const { fetcher, asked } = relays((_, round) => (round === 101 ? null : `genuine ${round}`))
  await fetchBeacons(rounds, beacons, fetcher)
  const askedRounds = new Set(asked.map((url) => Number(url.split('/').at(-1))))
  expect(askedRounds.has(101)).toBe(true)
  expect(askedRounds.size).toBeLessThan(rounds.length)
  expect(beacons.held.has(101)).toBe(false)
})

test('drand out of reach leaves the store as it was', async () => {
  const beacons = store()
  const { fetcher } = relays(() => null)
  await fetchBeacons([10], beacons, fetcher)
  expect(beacons.held.size).toBe(0)
})

/** A request seen by ``timedRelays``: when it started (fake ms), and whether it was dropped. */
type Request = { relay: string; round: number; at: number; aborted: boolean }

/** Relays on fake timers: ``answer(relay, round)`` gives the delay in ms and the body (null for a
 * failed request, ``'hang'`` for one that never answers). Requests honour their ``signal``. */
function timedRelays(answer: (relay: string, round: number) => [number, string | null | 'hang']) {
  const requests: Request[] = []
  let inFlight = 0
  let mostInFlight = 0
  const fetcher = ((url: string, init?: RequestInit) => {
    const [, relay, round] = url.match(/^https:\/\/([^/]+)\/[^/]+\/public\/(\d+)$/)!
    const request: Request = { relay: relay!, round: Number(round), at: Date.now(), aborted: false }
    requests.push(request)
    inFlight += 1
    mostInFlight = Math.max(mostInFlight, inFlight)
    const [delay, body] = answer(request.relay, request.round)
    return new Promise<Response>((resolve, reject) => {
      let answered = false
      init?.signal?.addEventListener('abort', () => {
        if (answered) return
        answered = request.aborted = true
        inFlight -= 1
        reject(new DOMException('aborted', 'AbortError'))
      })
      if (body === 'hang') return
      setTimeout(() => {
        if (answered) return
        answered = true
        inFlight -= 1
        if (body === null) reject(new TypeError('unreachable'))
        else resolve(new Response(body))
      }, delay)
    })
  }) as typeof fetch
  return { fetcher, requests, mostInFlight: () => mostInFlight }
}

async function fetchOnFakeTimers(rounds: number[], beacons: BeaconStore, fetcher: typeof fetch) {
  const done = fetchBeacons(rounds, beacons, fetcher)
  await vi.runAllTimersAsync()
  await done
}

const range = (n: number) => Array.from({ length: n }, (_, i) => 100 + i)

/** Fake timers with the clock at 0, so request times read as ms since the fetch began. */
function useFakeClock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: 0 })
}

afterEach(() => {
  vi.useRealTimers()
})

test('with drand healthy, each round is one request, the relays taken in turn', async () => {
  useFakeClock()
  const beacons = store()
  const { fetcher, requests } = timedRelays((_, round) => [100, `genuine ${round}`])
  await fetchOnFakeTimers(range(20), beacons, fetcher)
  expect(beacons.held.size).toBe(20)
  expect(requests).toHaveLength(20)
  expect(requests.slice(0, 4).map((r) => r.relay)).toEqual([...RELAYS])
})

test('rounds slide through the window, never more than its size at once', async () => {
  useFakeClock()
  const beacons = store()
  // Round 100 is slow (but not slow enough to hedge); the rest go past it instead of waiting.
  const { fetcher, requests, mostInFlight } = timedRelays((_, round) => [round === 100 ? 400 : 50, `genuine ${round}`])
  await fetchOnFakeTimers(range(30), beacons, fetcher)
  expect(beacons.held.size).toBe(30)
  expect(mostInFlight()).toBe(ROUNDS_IN_FLIGHT)
  expect(requests.find((r) => r.round === 100 + ROUNDS_IN_FLIGHT)!.at).toBe(50)
})

test('a relay that is down costs a second request, not the round', async () => {
  useFakeClock()
  const beacons = store()
  const { fetcher, requests } = timedRelays((relay, round) => [100, relay === RELAYS[1] ? null : `genuine ${round}`])
  await fetchOnFakeTimers(range(8), beacons, fetcher)
  expect(beacons.held.size).toBe(8)
  expect(requests).toHaveLength(10) // rounds 101 and 105 start at the relay that is down
  const retried = requests.filter((r) => r.round === 101)
  expect(retried.map((r) => [r.relay, r.at])).toEqual([
    [RELAYS[1], 0],
    [RELAYS[2], 100],
  ])
})

test('a slow relay gets company after half a second, and is dropped once another answers', async () => {
  useFakeClock()
  const beacons = store()
  const { fetcher, requests } = timedRelays((relay, round) => [relay === RELAYS[0] ? 3000 : 100, `genuine ${round}`])
  await fetchOnFakeTimers([100], beacons, fetcher)
  expect(beacons.held.has(100)).toBe(true)
  expect(requests.map((r) => [r.relay, r.at, r.aborted])).toEqual([
    [RELAYS[0], 0, true],
    [RELAYS[1], HEDGE_AFTER_MS, false],
  ])
})

test('a relay that never answers is given up at the deadline', async () => {
  useFakeClock()
  const beacons = store()
  const { fetcher, requests } = timedRelays(() => [0, 'hang'])
  await fetchOnFakeTimers([100], beacons, fetcher)
  expect(beacons.held.size).toBe(0)
  expect(requests.map((r) => r.at)).toEqual([0, 1, 2, 3].map((k) => k * HEDGE_AFTER_MS))
  expect(requests.every((r) => r.aborted)).toBe(true)
  expect(Date.now()).toBe(3 * HEDGE_AFTER_MS + RELAY_TIMEOUT_MS)
})

test('a forged answer is passed over for the next relay', async () => {
  useFakeClock()
  const beacons = store()
  const { fetcher, requests } = timedRelays((relay, round) => [100, relay === RELAYS[0] ? `forged ${round}` : `genuine ${round}`])
  await fetchOnFakeTimers([100], beacons, fetcher)
  expect(beacons.held.has(100)).toBe(true)
  expect(requests.map((r) => r.relay)).toEqual([RELAYS[0], RELAYS[1]])
})

test('with drand out of reach, only the first window is asked for', async () => {
  useFakeClock()
  const beacons = store()
  const { fetcher, requests } = timedRelays(() => [100, null])
  await fetchOnFakeTimers(range(50), beacons, fetcher)
  expect(beacons.held.size).toBe(0)
  expect(new Set(requests.map((r) => r.round))).toEqual(new Set(range(ROUNDS_IN_FLIGHT)))
  expect(requests).toHaveLength(ROUNDS_IN_FLIGHT * RELAYS.length)
})

test('rounds already in flight still finish when one fails everywhere', async () => {
  useFakeClock()
  const beacons = store()
  const { fetcher, requests } = timedRelays((_, round) => (round === 100 ? [10, null] : [200, `genuine ${round}`]))
  await fetchOnFakeTimers(range(20), beacons, fetcher)
  expect(new Set(requests.map((r) => r.round))).toEqual(new Set(range(ROUNDS_IN_FLIGHT)))
  expect([...beacons.held].sort()).toEqual(range(ROUNDS_IN_FLIGHT).slice(1))
})
