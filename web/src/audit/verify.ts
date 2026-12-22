import type { PublicEntry, PublicResult } from '../public/publicApi'
import { fetchBeacons } from './beacons'
import type { Engine } from './engine'
import { batchName, list, type Problem, problemWords, status, winnersDifference } from './words'

/** Checking an event's draws in the browser (issues #25, #107), from its audit bundle and drand
 * alone. The Rust core, compiled to WebAssembly (``crates/glassbowl-wasm``), does the checking, the
 * same code as the native glassbowl-verify and the server:
 *
 * 1. the bundle is this event's (the ID in the page's address, the one the QR code carries);
 * 2. the audit log's hash chain is intact;
 * 3. the entry list is the one locked in before the first draw (each leaf, and the root);
 * 4. the draw events are the ones in the audit log;
 * 5. replaying them gives every published commitment, status and winner, and each batch was
 *    locked in before its random number existed;
 * 6. each random number is drand's own, fetched from drand's relays here and checked by the core
 *    against drand's public key (the signature in the bundle is checked too, and instead when no
 *    relay answers).
 *
 * The page adds one check of its own: 7. the results this page shows are the bundle's, where both
 * are about the same record. Then it words the first thing that didn't match.
 *
 * What it can't show alone: a whole log rewritten after the event, or its end cut off and
 * re-written, still links up and replays. Only a head seen earlier catches those, so the verdict
 * names the record it checked and its hash, to compare with one shown at the event. */

export const BUNDLE_FORMAT = 'glassbowl-bundle/v1'

type AuditRow = { seq: number; type: string; at: string; payload: Record<string, unknown>; prevHash: string; hash: string }
type BundleBatch = Omit<PublicResult, 'seq'> & { beacon: { round: number; randomness: string; signature: string } | null }

/** The bundle as ``/public/events/{id}/bundles/{upto}`` serves it. */
export type Bundle = {
  format: string
  algorithm: string
  event: string
  raffleId: string
  upto: number
  entries: { count: number; poolRoot: string; list: PublicEntry[] } | null
  draws: unknown[]
  batches: BundleBatch[]
  audit: AuditRow[]
}

/** One commitment as checked: what it said, so the page can tell when it has changed since. */
export type BatchCheck = {
  round: number
  batch: number
  state: 'checked' | 'mismatch' | 'unchecked'
  commitmentHash: string
  status: string
  winners: string[]
  redraws: number
}

/** The first difference, side by side: "3rd winner of the batch · Published GB-1277 · Re-run here
 * GB-1301". */
export type Difference = { label: string; published: string; rerun: string; note: string }

/** Where the check has got to, for the screen. */
export type Progress =
  | { step: 'audit' | 'entries' | 'beacons' }
  | { step: 'batches'; done: number; total: number }

export type Summary = { batches: number; winners: number; redraws: number; voids: number; beacons: number }

export type Verdict = {
  ok: boolean
  /** The check couldn't finish for a reason that says nothing about the draws (an error in this
   * browser, say): not a mismatch. */
  inconclusive: boolean
  /** What didn't match, in plain words; ``null`` when everything did. */
  problem: string | null
  /** The core's code for it (docs/verification.md), or ``PAGE_RESULTS_MISMATCH`` for the page's
   * own check; ``null`` when everything matched or the check couldn't finish. */
  code: string | null
  /** The batch the first difference is in (an index into ``batches``), if it's in one. */
  at: number | null
  difference: Difference | null
  /** What was checked, for "6 batches, 17 winners". */
  summary: Summary
  /** Every commitment in the bundle, in order, voided ones included. */
  batches: BatchCheck[]
  /** The audit record the bundle goes up to, and its hash: the head to compare with one shown
   * earlier. */
  upto: number
  head: string | null
  /** Where the random numbers were checked: drand's relays, the signatures in the bundle (no
   * relay answered), or some of each. */
  beacons: 'drand' | 'bundle' | 'mixed' | 'none'
}

export type Options = {
  /** The results this page shows, in index order (``undefined`` where one isn't loaded). */
  published?: readonly (PublicResult | undefined)[]
  /** How to reach drand's relays; the page's ``fetch`` by default. */
  fetch?: typeof fetch
  /** Where the check has got to, for the screen. */
  onProgress?: (progress: Progress) => void
  /** Genuine beacons already fetched (the engine's ``Beacons``). They never change, so the page
   * keeps one for its lifetime and a check after the next batch fetches only the new round. */
  beacons?: InstanceType<Engine['Beacons']>
}

/** The core's verdict, as ``Verdict::to_json`` in ``crates/glassbowl-core/src/verify/mod.rs``. */
type CoreVerdict = {
  ok: boolean
  problem: Problem | null
  at: number | null
  summary: Summary
  upto: number
  head: string | null
  beacons: Verdict['beacons']
  checked: { round: number; batch: number }[]
}

/** The page's own check found its results differ from the record. */
export const PAGE_RESULTS_MISMATCH = 'PAGE_RESULTS_MISMATCH'

/** Findings about the bundle as a whole, before its batches can be read. */
const UNREADABLE = new Set(['NOT_A_BUNDLE', 'UNKNOWN_FORMAT', 'MALFORMED'])

type Finding = { problem: string; code: string; at: number | null; difference: Difference | null }

/** Checks ``bytes`` (the bundle, as served) as the record of event ``eventId``, end to end. Never
 * throws: the verdict says what's wrong. */
export async function verifyBundle(engine: Engine, eventId: string, bytes: Uint8Array, options: Options = {}): Promise<Verdict> {
  const progress = options.onProgress ?? (() => {})
  const onCore = (step: string, done: number, total: number) =>
    progress(step === 'batches' ? { step, done, total } : { step: step as 'audit' | 'entries' })
  try {
    const check = engine.prepare(bytes, eventId, onCore)
    if (check.prepared) {
      progress({ step: 'beacons' })
      await fetchBeacons([...check.beacon_rounds()].map(Number), options.beacons ?? keptBeacons(engine), options.fetch ?? fetch.bind(globalThis))
      await yieldToScreen()
    }
    const core = JSON.parse(check.finish(options.beacons ?? keptBeacons(engine), onCore)) as CoreVerdict
    const bundle = core.problem && UNREADABLE.has(core.problem.code) ? null : (JSON.parse(new TextDecoder().decode(bytes)) as Bundle)
    return judge(core, bundle, options.published)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      inconclusive: true,
      problem: `The check couldn’t finish on this device (${reason}).`,
      code: null,
      at: null,
      difference: null,
      summary: { batches: 0, winners: 0, redraws: 0, voids: 0, beacons: 0 },
      batches: [],
      upto: 0,
      head: null,
      beacons: 'none',
    }
  }
}

/** The page's verdict from the core's: the page's own check on each batch the core passed, then
 * the first finding of either, in batch order, worded. */
function judge(core: CoreVerdict, bundle: Bundle | null, published: Options['published']): Verdict {
  const checkedUpTo = core.at ?? core.checked.length
  let finding: Finding | null = null
  for (let i = 0; bundle && i < checkedUpTo && !finding; i += 1) {
    finding = checkPublished(published?.[i], bundle, i)
  }
  if (!finding && core.problem) {
    const { text, difference } = problemWords(core.problem)
    finding = { problem: text, code: core.problem.code, at: core.at, difference }
  }
  const passed = finding?.at ?? (finding ? 0 : checkedUpTo)
  const batches: BatchCheck[] = (bundle?.batches ?? []).map((b, i) => ({
    round: b.round,
    batch: b.batch,
    state: i < passed ? 'checked' : i === finding?.at ? 'mismatch' : 'unchecked',
    commitmentHash: b.commitmentHash,
    status: b.status,
    winners: b.winners,
    redraws: b.replacements.length,
  }))
  return {
    ok: finding === null,
    inconclusive: false,
    problem: finding?.problem ?? null,
    code: finding?.code ?? null,
    at: finding?.at ?? null,
    difference: finding?.difference ?? null,
    summary: core.summary,
    batches,
    upto: core.upto,
    head: core.head,
    beacons: core.beacons,
  }
}

/** The page's own copy of a result must agree with the record (whose ``i``-th batch the core has
 * already found to be what re-running the draws gives). A result is the batch as of one record
 * (``seq``) and the bundle is as of ``upto``: when they're about different records, one is newer,
 * and only the commitment is compared (the page offers to check again instead). */
function checkPublished(result: PublicResult | undefined, bundle: Bundle, i: number): Finding | null {
  if (!result) return null
  const record = bundle.batches[i]!
  const name = batchName(record)
  const found = (problem: string, difference: Difference | null = null): Finding => ({ problem, code: PAGE_RESULTS_MISMATCH, at: i, difference })
  if (result.commitmentHash !== record.commitmentHash) return found(`${name}: this page shows a different batch from the record.`)
  if (result.seq !== lastRecordAbout(bundle, i)) return null
  if (result.status !== record.status) {
    return found(`${name}: this page says ${status(result.status)}, but the record says ${status(record.status)}.`)
  }
  if (!sameJson(result.winners, record.winners)) {
    const position = 1 + Math.max(0, [...result.winners, ...record.winners].findIndex((_, j) => result.winners[j] !== record.winners[j]))
    return found(
      `${name}: this page shows ${list(result.winners)}, but the record’s draw gives ${list(record.winners)}.`,
      winnersDifference(position, result.winners, record.winners, record.commitment.beaconRound),
    )
  }
  if (!sameJson(result.replacements, record.replacements)) return found(`${name}: this page shows other redraws than the record.`)
  return null
}

/** The seq of the last audit record about the ``index``-th commitment: its commit and everything up
 * to the next commit (reveal, redraws, void), disqualifications aside. Batch numbers repeat after a
 * void, so it's by position. */
function lastRecordAbout(bundle: Bundle, index: number): number {
  const draws = bundle.audit.filter((r) => r.type.startsWith('draw.'))
  const commits = draws.flatMap((record, at) => (record.type === 'draw.commit' ? [at] : []))
  const from = commits[index]
  if (from === undefined) return 0
  const about = draws.slice(from, commits[index + 1] ?? draws.length).filter((r) => r.type !== 'draw.disqualify')
  return about.at(-1)?.seq ?? 0
}

/** Two JSON values are the same: key order aside. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameJson(x, b[i]))
  }
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    const keys = Object.keys(a)
    return (
      keys.length === Object.keys(b).length &&
      keys.every((k) => Object.hasOwn(b, k) && sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
    )
  }
  return a === b
}

/** One store per engine when the caller keeps none, so a check run twice fetches each round once. */
const stores = new WeakMap<Engine, InstanceType<Engine['Beacons']>>()
function keptBeacons(engine: Engine): InstanceType<Engine['Beacons']> {
  let store = stores.get(engine)
  if (!store) stores.set(engine, (store = new engine.Beacons()))
  return store
}

const yieldToScreen = () => new Promise((resolve) => setTimeout(resolve, 0))
