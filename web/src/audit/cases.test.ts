import { parseJson, RELAYS } from 'glassbowl-draw'
import { expect, test } from 'vitest'

import casesRaw from '../../../vectors/bundles/cases.json?raw'
import { caseWords } from './fixtures/caseWords'
import { type Bundle, verifyBundle } from './verify'

/** The shared bundle cases (``vectors/bundles``): the Verify button must give each the verdict
 * glassbowl-verify gives it (``packages/glassbowl-verify/tests/test_verify.py``). */

type Case = {
  name: string
  bundle: string
  drand: 'up' | 'down' | 'forged' | 'wrong-round' | 'first-only' | 'not-first' | 'truncated'
  ok: boolean
  inconclusive: boolean
  at: number | null
  beacons?: string
  event?: string
}

const files = import.meta.glob<string>('../../../vectors/bundles/*.json', { query: '?raw', import: 'default', eager: true })
const load = (name: string) => parseJson(files[`../../../vectors/bundles/${name}`]!) as Bundle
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
  const bundle = load(c.bundle)
  const verdict = await verifyBundle(c.event ?? bundle.event, bundle, { fetch: relays(c.drand), beacons: new Map() })
  expect({ ok: verdict.ok, inconclusive: verdict.inconclusive, at: verdict.at, problem: verdict.problem === null }).toEqual({
    ok: c.ok,
    inconclusive: c.inconclusive,
    at: c.at,
    problem: c.ok,
  })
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
