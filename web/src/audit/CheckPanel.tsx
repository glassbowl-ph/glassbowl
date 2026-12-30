import { useEffect, useRef, useState } from 'react'

import { DownloadIcon, DrawIcon, SearchIcon, ShareIcon, TickIcon, VerifiedIcon, WarningIcon } from '../components/icons'
import { Receipt } from '../components/public/Receipt'
import { Button } from '../components/ui/Button'
import { shortHash } from '../components/ui/shortHash'
import { counted, formatCount, plural } from '../lib/counts'
import { formatClockTime } from '../lib/dates'
import { SOURCES } from '../pages/sources'
import { bundleAt, publicBundle } from '../public/publicApi'
import { asideMarks, batchLabel, type Row } from './record'
import { saveFile } from './save'
import type { CheckState } from './useCheck'
import type { BatchCheck, Progress, Verdict } from './verify'

/** The one-click check (boards 6.1–6.4), as a receipt that prints (audit.html's "Check the draws
 * yourself"): the button beside a short blank slip, then the check running on this device line by
 * line, then either "Everything checks out" or the first difference, in plain words. "Checked" is
 * only ever this check's result; a batch's own status stays "Drawn". */
export function CheckPanel({ eventId, eventName, rows, state, stale, onStart, onFindId }: {
  eventId: string
  eventName: string
  /** Every commitment on the page, in order: names the batches while they're checked. */
  rows: Row[]
  state: CheckState
  /** The page's results have changed since the check ran (a batch drawn, redrawn or voided). */
  stale: boolean
  onStart: () => void
  onFindId: () => void
}) {
  const paper = useRef<HTMLDivElement>(null)
  // Focus follows the check: to its heading when it starts and again when it finishes.
  const finished = state.phase === 'running' ? 'running' : state.phase
  useEffect(() => {
    if (finished !== 'idle') paper.current?.querySelector<HTMLElement>('#verify-heading')?.focus()
  }, [finished])
  return (
    <section className="audit-check" aria-labelledby="check-heading">
      <div className="audit-check__intro">
        <p className="page-eyebrow">Don’t take our word for it</p>
        <h2 id="check-heading" className="heading-1 audit-check__title">
          Check the draws yourself
        </h2>
        <p className="audit-check__lede">Re-runs each draw here in your browser and compares it with the published winners.</p>
        <div className="audit-check__actions">
          {state.phase === 'idle' && (
            <Button size="large" onClick={onStart}>
              <VerifiedIcon size={20} />
              Check every batch on this device
            </Button>
          )}
          <Download eventId={eventId} />
        </div>
      </div>
      <div ref={paper} className="audit-check__paper">
        <p role="status" className="visually-hidden">
          {announcement(state)}
        </p>
        {state.phase === 'idle' ? (
          <div className="audit-check__blank">
            <span className="audit-check__holes" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
            <p>Your check prints here, line by line, as your device re-runs each batch.</p>
          </div>
        ) : (
          <Receipt label="Your check" head={[eventName, state.phase === 'done' ? formatClockTime(state.at) : 'now']}>
            <div className="audit-verify" aria-busy={state.phase === 'running'}>
              {state.phase === 'running' && <Running rows={rows} progress={state.progress} />}
              {state.phase === 'unsupported' && (
                <>
                  <h3 id="verify-heading" tabIndex={-1} className="heading-3 audit-verify__title">
                    This browser can’t run the check
                  </h3>
                  <p className="alert">
                    The check runs as WebAssembly, which this browser doesn’t support. Update your browser, try another one, or use
                    the <a href={SOURCES.checker}>command-line verifier</a>; the draws themselves aren’t in question.
                  </p>
                </>
              )}
              {state.phase === 'failed' && (
                <>
                  <h3 id="verify-heading" tabIndex={-1} className="heading-3 audit-verify__title">
                    The check couldn’t start
                  </h3>
                  <p className="alert">The record couldn’t be fetched. Check your connection and try again.</p>
                  <div className="audit-verify__actions">
                    <Button onClick={onStart}>Try again</Button>
                  </div>
                </>
              )}
              {state.phase === 'done' && state.verdict.ok && (
                <Passed verdict={state.verdict} at={state.at} eventId={eventId} eventName={eventName} rows={rows} stale={stale} onStart={onStart} onFindId={onFindId} />
              )}
              {state.phase === 'done' && state.verdict.inconclusive && <Inconclusive verdict={state.verdict} onStart={onStart} />}
              {state.phase === 'done' && !state.verdict.ok && !state.verdict.inconclusive && (
                <Failed verdict={state.verdict} at={state.at} eventId={eventId} eventName={eventName} rows={rows} stale={stale} onStart={onStart} />
              )}
            </div>
          </Receipt>
        )}
      </div>
    </section>
  )
}

/** One short line for screen readers, always in the same live region: the step lists change too
 * much to be read out as they go. */
function announcement(state: CheckState): string {
  switch (state.phase) {
    case 'running':
      return 'Checking on this device…'
    case 'failed':
      return 'The check couldn’t start.'
    case 'unsupported':
      return 'This browser can’t run the check.'
    case 'done':
      return state.verdict.ok ? 'Everything checks out.' : state.verdict.inconclusive ? 'The check couldn’t finish.' : 'Something doesn’t match.'
    default:
      return ''
  }
}

/** Saves the whole record (the bundle) as a file. */
function Download({ eventId }: { eventId: string }) {
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const download = async () => {
    setSaving(true)
    setFailed(false)
    try {
      const { blob, name } = await publicBundle(eventId)
      saveFile(blob, name)
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <Button variant="ghost" disabled={saving} onClick={() => void download()}>
        <DownloadIcon />
        {saving ? 'Preparing the record…' : 'Download the full record'}
      </Button>
      <p role="status" className="audit-check__answer">
        {failed && 'The record couldn’t be downloaded. Check your connection and try again.'}
      </p>
    </>
  )
}

// --- running (board 6.2) --------------------------------------------------------------------

/** "phone" on a phone-sized screen (board 6.2), else "device". */
function deviceWord(): 'phone' | 'device' {
  return window.matchMedia?.('(max-width: 600px)').matches ? 'phone' : 'device'
}

type Step = { key: string; state: 'done' | 'now' | 'todo'; text: string }

const ORDER = ['audit', 'entries', 'beacons', 'batches'] as const

function Running({ rows, progress }: { rows: Row[]; progress: Progress | null }) {
  const reached = progress ? ORDER.indexOf(progress.step) : -1
  const stateOf = (i: number): Step['state'] => (i < reached ? 'done' : i === reached ? 'now' : 'todo')
  const known = progress?.step === 'batches'
  const total = progress?.step === 'batches' ? progress.total : rows.length
  const done = progress?.step === 'batches' ? progress.done : 0
  const steps: Step[] = [
    { key: 'audit', state: stateOf(0), text: 'The audit log is complete and unbroken' },
    { key: 'entries', state: stateOf(1), text: 'The entry list matches its fingerprint' },
    { key: 'beacons', state: stateOf(2), text: 'The random numbers are genuine drand quicknet rounds, signature checked' },
    ...batchSteps(rows.slice(0, total), reached < 3 ? -1 : done),
  ]
  return (
    <>
      <CheckHead title={`Checking on this ${deviceWord()}`} focus done={done} total={total} known={known} />
      <Steps steps={steps} />
    </>
  )
}

/** The receipt's top, running and finished alike: what it is, that nothing leaves the device, and
 * how many batches are checked. ``focus`` makes the heading the one focus moves to (while running;
 * once finished, focus goes to the verdict). */
function CheckHead({ title, focus = false, done, total, known = true }: {
  title: string
  focus?: boolean
  done: number
  total: number
  /** Whether the number of batches is known yet (the bar's values are left out until it is). */
  known?: boolean
}) {
  return (
    <>
      <h3 {...(focus ? { id: 'verify-heading', tabIndex: -1 } : {})} className="heading-3 audit-verify__title">
        {title}
      </h3>
      <p className="muted">
        Nothing is sent anywhere. Your {deviceWord()} fetches the record and the random numbers, and re-runs every draw itself.
      </p>
      <div className="audit-verify__progress">
        <div className="meter meter--animated" role="progressbar" aria-label="Batches checked" {...(known ? { 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': done } : {})}>
          <span style={{ width: total ? `${(done / total) * 100}%` : known ? '100%' : '0%' }} />
        </div>
        <span className="muted">
          {done} of {counted(total, 'batch', 'batches')}
        </span>
      </div>
    </>
  )
}

/** One line per run of batches in the same state and round: "Round 2 · Batches 1–2 give the
 * same winners", "Re-running Round 2 · Batch 3…", "Round 2 · Batches 4–5". ``current`` is the
 * batch being checked, or -1 before the batches start. */
function batchSteps(rows: Row[], current: number): Step[] {
  const stateOf = (i: number): Step['state'] => (current < 0 || i > current ? 'todo' : i < current ? 'done' : 'now')
  const groups: { state: Step['state']; rows: Row[] }[] = []
  rows.forEach((row, i) => {
    const state = stateOf(i)
    const last = groups.at(-1)
    if (last && last.state === state && state !== 'now' && last.rows[0]!.round === row.round) last.rows.push(row)
    else groups.push({ state, rows: [row] })
  })
  return groups.map(({ state, rows: group }) => {
    const first = group[0]!
    const name = group.length === 1 ? `Round ${first.round} · Batch ${first.batch}` : `Round ${first.round} · ${batchRange(group)}`
    const text =
      state === 'now'
        ? `Re-running ${name}…`
        : state === 'todo'
          ? name
          : group.length === 1 && first.winners.length > 0 && first.status === 'REVEALED'
            ? `${name} gives the same ${counted(first.winners.length, 'winner', 'winners')}`
            : `${name} ${plural(group.length, 'matches', 'match')}`
    return { key: `${first.index}-${state}`, state, text }
  })
}

/** "Batches 1–3"; "2 batches" when a number repeats (a batch voided and locked in again). */
function batchRange(rows: Row[]): string {
  const first = rows[0]!.batch
  const last = rows.at(-1)!.batch
  return first === last ? `${rows.length} batches` : `Batches ${first}–${last}`
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ul className="audit-verify__steps">
      {steps.map((step) => (
        <li key={step.key} className={`audit-verify__step audit-verify__step--${step.state}`}>
          {step.state === 'done' && <TickIcon size={20} />}
          {step.state === 'now' && <DrawIcon />}
          {step.state === 'todo' && <span className="audit-verify__todo" aria-hidden="true" />}
          <span>
            <span className="visually-hidden">{step.state === 'done' ? 'Done: ' : step.state === 'now' ? 'Now: ' : 'Still to check: '}</span>
            {step.text}
          </span>
        </li>
      ))}
    </ul>
  )
}

// --- results (boards 6.3 and 6.4) ------------------------------------------------------------

function Passed({ verdict, at, eventId, eventName, rows, stale, onStart, onFindId }: {
  verdict: Verdict
  rows: Row[]
  at: Date
  eventId: string
  eventName: string
  stale: boolean
  onStart: () => void
  onFindId: () => void
}) {
  const { batches, winners, redraws, voids } = verdict.summary
  const including = [
    redraws > 0 && plural(redraws, 'the redraw', 'the redraws'),
    voids > 0 && plural(voids, 'the set-aside batch', 'the set-aside batches'),
  ].filter(Boolean)
  const all = batches === 1 ? 'The batch gives' : `All ${formatCount(batches)} batches give`
  const steps: Step[] = [
    { key: 'audit', state: 'done', text: 'The audit log is complete and unbroken' },
    { key: 'entries', state: 'done', text: 'The entry list matches its fingerprint' },
    { key: 'beacons', state: 'done', text: 'The random numbers are genuine drand quicknet rounds, signature checked' },
    ...checkedSteps(verdict.batches, rows),
  ]
  const share = `I checked “${eventName}” on Glassbowl at ${formatClockTime(at)}: everything checks out. ${all} exactly the published winners.${headNote(verdict)}`
  return (
    <>
      <CheckHead title={`Checked on this ${deviceWord()}`} done={verdict.batches.length} total={verdict.batches.length} />
      <Steps steps={steps} />
      <div className="audit-verdict">
        <span className="audit-verdict__seal">
          <TickIcon size={26} />
        </span>
        <div>
          <h3 id="verify-heading" tabIndex={-1} className="heading-3">
            Everything checks out
          </h3>
          <p>
            Re-run on this {deviceWord()} at {formatClockTime(at)}.{' '}
            {batches === 0
              ? 'Nothing has been drawn yet, so there are no winners to compare.'
              : `${all} exactly the published winners${including.length > 0 ? `, including ${including.join(' and ')}` : ''}.`}
          </p>
        </div>
      </div>
      <dl className="audit-totals">
        <div>
          <dt>Entry list</dt>
          <dd>matches its fingerprint</dd>
        </div>
        <div>
          <dt>Random numbers</dt>
          <dd>{beaconTotal(verdict)}</dd>
        </div>
        <div>
          <dt>Batches</dt>
          <dd>{batches === 0 ? 'none drawn yet' : `${formatCount(batches)}, ${counted(winners, 'winner', 'winners')}, the same order`}</dd>
        </div>
        <div>
          <dt>Audit log</dt>
          <dd>complete, up to record {verdict.upto}</dd>
        </div>
      </dl>
      {(verdict.beacons === 'bundle' || verdict.beacons === 'mixed') && <p className="audit-verify__note">{beaconSource(verdict)}.</p>}
      {verdict.head && (
        <p className="audit-verify__note">
          Last record’s hash{' '}
          <code className="audit-verify__hash" title={verdict.head}>
            {shortHash(verdict.head, 4, 4)}
          </code>
          : if a copy taken earlier shows the same hash, nothing was rewritten.
        </p>
      )}
      {stale && <Stale onStart={onStart} />}
      <div className="audit-verify__actions">
        <Button onClick={onFindId}>
          <SearchIcon />
          Find your ID
        </Button>
        <ShareButton text={share} eventId={eventId} upto={verdict.upto} />
      </div>
    </>
  )
}

/** Each batch the finished check matched, one line each as audit.html prints them: "Round 2 ·
 * Batch 1 gives the same 3 winners", "Round 2 · Batch 3 (set aside) matches", and the batch locked
 * in in its place "(locked in again)", as the record's rows name them. A long record keeps
 * the running check's lines, a run of batches to a line, so the slip stays readable. */
function checkedSteps(batches: readonly BatchCheck[], rows: Row[]): Step[] {
  if (batches.length > MAX_BATCH_LINES) return batchSteps(rows.slice(0, batches.length), batches.length)
  const marks = asideMarks(batches)
  return batches.map((b, i) => {
    const { mark } = marks[i]
    const name = `Round ${b.round} · ${batchLabel(b.batch, mark) ?? `Batch ${b.batch}`}`
    const same = `${name} gives the same ${counted(b.winners.length, 'winner', 'winners')}`
    const text =
      mark === 'aside'
        ? `${name} matches`
        : b.winners.length > 0 && (mark === 'again' || b.status === 'REVEALED')
          ? same
          : mark === null && b.status === 'COMMITTED'
            ? `${name} (locked in) matches`
            : `${name} matches`
    return { key: `checked-${i}`, state: 'done', text }
  })
}

/** Past this many batches, the finished check prints a run of batches to a line. */
const MAX_BATCH_LINES = 12

/** The random numbers' line in the totals: how many, and where their signatures were checked. */
function beaconTotal(verdict: Verdict): string {
  const n = verdict.summary.beacons
  if (n === 0) return 'none used yet'
  if (verdict.beacons === 'bundle') return `${n}, signed (checked from the record)`
  if (verdict.beacons === 'mixed') return `${n}, signed (some checked from the record)`
  return `${n}, all genuine and signed`
}

function Failed({ verdict, at, eventId, eventName, rows, stale, onStart }: {
  verdict: Verdict
  at: Date
  eventId: string
  eventName: string
  rows: Row[]
  stale: boolean
  onStart: () => void
}) {
  const where = verdict.at !== null ? verdict.batches[verdict.at] : undefined
  const named = where ? `Round ${where.round} · Batch ${where.batch}` : null
  const difference = verdict.difference
  const share = `I checked “${eventName}” on Glassbowl at ${formatClockTime(at)} and something doesn’t match. ${verdict.problem ?? ''}${headNote(verdict)}`
  return (
    <>
      <div className="audit-verdict audit-verdict--bad">
        <span className="audit-verdict__seal">
          <WarningIcon size={26} />
        </span>
        <div>
          <h3 id="verify-heading" tabIndex={-1} className="heading-3">
            Something doesn’t match
          </h3>
          <p>
            {named
              ? `The first difference is in ${named}. Everything before it matched; nothing after it was checked.`
              : `${verdict.problem} Nothing after it was checked.`}
          </p>
        </div>
      </div>
      {named && (
        <div className="audit-verify__difference">
          <p className="audit-verify__label">{difference?.label ?? 'What differs'}</p>
          {difference && (
            <dl>
              <div>
                <dt>Published</dt>
                <dd>{difference.published}</dd>
              </div>
              <span className="audit-verify__ne" aria-hidden="true">
                ≠
              </span>
              <div>
                <dt>Re-run here</dt>
                <dd>{difference.rerun}</dd>
              </div>
            </dl>
          )}
          <p className="muted">{difference?.note ?? verdict.problem}</p>
        </div>
      )}
      {stale && <Stale onStart={onStart} />}
      <p className="audit-verify__tell">Tell the organiser and share this result; it includes everything needed to repeat the check.</p>
      <div className="audit-verify__actions">
        <ShareButton text={share} eventId={eventId} upto={verdict.upto} primary />
        <Button variant="ghost" onClick={onStart}>
          Check again
        </Button>
      </div>
      <details className="audit-verify__details">
        <summary>Show technical details</summary>
        <dl>
          <div>
            <dt>What didn’t match</dt>
            <dd>{verdict.problem}</dd>
          </div>
          <div>
            <dt>Record checked</dt>
            <dd>
              <a href={bundleAt(eventId, verdict.upto)}>Up to audit record {verdict.upto}</a>
            </dd>
          </div>
          <div>
            <dt>Last record’s hash</dt>
            <dd className="audit-verify__hash">{verdict.head ?? 'none'}</dd>
          </div>
          <div>
            <dt>Batches checked</dt>
            <dd>
              {verdict.batches.filter((b) => b.state === 'checked').length} of {Math.max(verdict.batches.length, rows.length)} matched before
              the difference
            </dd>
          </div>
          <div>
            <dt>Random numbers</dt>
            <dd>{beaconSource(verdict)}</dd>
          </div>
          <div>
            <dt>Algorithm</dt>
            <dd>glassbowl-draw/v1</dd>
          </div>
        </dl>
      </details>
    </>
  )
}

/** Where the random numbers were checked, for the technical details. */
function beaconSource(verdict: Verdict): string {
  switch (verdict.beacons) {
    case 'bundle':
      return 'Checked against the signatures in the record (drand couldn’t be reached)'
    case 'mixed':
      return 'Some fetched from drand’s relays, the rest checked against the signatures in the record; all against drand’s public key'
    case 'none':
      return 'None used yet'
    default:
      return 'Fetched from drand’s relays and checked against drand’s public key'
  }
}

/** The head checked, so anyone can compare it with one shown at the event. */
const headNote = (verdict: Verdict) => (verdict.head ? ` Audit record ${verdict.upto}, hash ${verdict.head}.` : '')

/** The check stopped for a reason that says nothing about the draws: not red. */
function Inconclusive({ verdict, onStart }: { verdict: Verdict; onStart: () => void }) {
  return (
    <>
      <h3 id="verify-heading" tabIndex={-1} className="heading-3 audit-verify__title">
        The check couldn’t finish
      </h3>
      <p className="alert">{verdict.problem} This says nothing about the draws: try again, or in another browser.</p>
      <div className="audit-verify__actions">
        <Button onClick={onStart}>Check again</Button>
      </div>
    </>
  )
}

function Stale({ onStart }: { onStart: () => void }) {
  return (
    <div className="audit-verify__stale">
      <p className="muted">The results have changed since this check.</p>
      <Button variant="secondary" size="small" onClick={onStart}>
        Check again
      </Button>
    </div>
  )
}

/** Shares the result with the page's link and the exact record checked, or copies it where the
 * device can't share. */
function ShareButton({ text, eventId, upto, primary = false }: { text: string; eventId: string; upto: number; primary?: boolean }) {
  const [copied, setCopied] = useState(false)
  const full = `${text} Check it yourself: ${window.location.href} (record: ${bundleAt(eventId, upto)})`
  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Glassbowl check', text: full })
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(full)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return (
    <Button variant={primary ? 'primary' : 'ghost'} onClick={() => void share()}>
      <ShareIcon />
      {copied ? 'Copied to share' : 'Share this result'}
    </Button>
  )
}
