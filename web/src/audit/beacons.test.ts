import { expect, test } from 'vitest'

import { BEACONS_AT_ONCE, type BeaconStore, CHAIN_HASH, fetchBeacons, RELAYS } from './beacons'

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

test('once a round fails on every relay, later groups are not asked for', async () => {
  const rounds = Array.from({ length: BEACONS_AT_ONCE * 2 }, (_, i) => 100 + i)
  const beacons = store()
  const { fetcher, asked } = relays((_, round) => (round === 101 ? null : `genuine ${round}`))
  await fetchBeacons(rounds, beacons, fetcher)
  const askedRounds = new Set(asked.map((url) => Number(url.split('/').at(-1))))
  expect([...askedRounds].sort()).toEqual(rounds.slice(0, BEACONS_AT_ONCE))
  expect(beacons.held.has(101)).toBe(false)
  expect(beacons.held.size).toBe(BEACONS_AT_ONCE - 1)
})

test('drand out of reach leaves the store as it was', async () => {
  const beacons = store()
  const { fetcher } = relays(() => null)
  await fetchBeacons([10], beacons, fetcher)
  expect(beacons.held.size).toBe(0)
})
