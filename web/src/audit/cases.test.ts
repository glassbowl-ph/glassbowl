// @vitest-environment node
import { expect, test } from 'vitest'

import casesRaw from '../../../vectors/bundles/cases.json?raw'
import { RELAYS } from './beacons'
import { caseWords } from './fixtures/caseWords'
import { testEngine } from './testing/engine'
import { type Bundle, verifyBundle } from './verify'

/** The shared bundle cases (``vectors/bundles``), through the WebAssembly build of the core: the
 * Verify button must give each the verdict glassbowl-verify gives it (``at``, and ``code`` where
 * cases.json names one), in the words the page has always used (``fixtures/caseWords``). */

type Case = {
  name: string
  bundle: string
  drand: 'up' | 'down' | 'forged' | 'wrong-round' | 'first-only' | 'not-first' | 'truncated'
  ok: boolean
  inconclusive: boolean
  at: number | null
  code?: string
  beacons?: string
  event?: string
}

const files = import.meta.glob<string>('../../../vectors/bundles/*.json', { query: '?raw', import: 'default', eager: true })
const raw = (name: string) => files[`../../../vectors/bundles/${name}`]!
const load = (name: string) => JSON.parse(raw(name)) as Bundle
const { cases } = JSON.parse(casesRaw) as { cases: Case[] }

const flip = (hex: string) => hex.slice(0, -1) + (Number.parseInt(hex.at(-1)!, 16) ^ 1).toString(16)

/** drand's relays, answering as the case says, with drand's genuine beacons (the real bundle's). */
function relays(mode: Case['drand']): typeof fetch {
  const genuine = new Map(load('real.json').batches.flatMap((b) => (b.beacon ? [[b.beacon.round, b.beacon] as const] : [])))
  const first = Math.min(...genuine.keys())
  return (async (url: string) => {
    const round = Number(url.split('/').at(-1))
    let beacon = genuine.get(round)
    const skipped = (mode === 'first-only' && round !== first) || (mode === 'not-first' && round === first)
    if (mode === 'down' || !beacon || skipped) throw new TypeError('unreachable')
    if (mode === 'truncated' && url.startsWith(`https://${RELAYS[0]}/`)) return new Response(JSON.stringify(beacon).slice(0, 40))
    if (mode === 'forged') beacon = { ...beacon, signature: flip(beacon.signature) }
    if (mode === 'wrong-round') beacon = [...genuine.values()].find((b) => b.round !== round)!
    return new Response(JSON.stringify(beacon))
  }) as typeof fetch
}

test.each(cases.map((c) => [c.name, c] as const))('%s', async (_, c) => {
  const bytes = new TextEncoder().encode(raw(c.bundle))
  const event = c.event ?? load('real.json').event
  const verdict = await verifyBundle(testEngine, event, bytes, { fetch: relays(c.drand), beacons: new testEngine.Beacons() })
  expect({ ok: verdict.ok, inconclusive: verdict.inconclusive, at: verdict.at, problem: verdict.problem === null }).toEqual({
    ok: c.ok,
    inconclusive: c.inconclusive,
    at: c.at,
    problem: c.ok,
  })
  if (c.code) expect(verdict.code).toBe(c.code)
  if (c.beacons) expect(verdict.beacons).toBe(c.beacons)
  expect({ problem: verdict.problem, difference: verdict.difference }).toEqual(caseWords[c.name])
})

test('every case has its words', () => {
  expect(Object.keys(caseWords).sort()).toEqual(cases.map((c) => c.name).sort())
})

test('every bundle file is used by a case', () => {
  const used = new Set(cases.map((c) => c.bundle))
  const present = Object.keys(files)
    .map((path) => path.split('/').at(-1)!)
    .filter((name) => name !== 'cases.json')
  expect(present.filter((name) => !used.has(name))).toEqual([])
})
