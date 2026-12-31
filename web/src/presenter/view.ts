import type { RevealMode } from '../api'
import { isLateNumber, LATE_NUMBER_REASONS, nextBatchWinners } from '../components/draw/rules'
import { type WinnerLayout, winnerLayout } from '../components/presenter/layout'
import type { ProjectorWinnerData } from '../components/presenter/Projector'
import { nameOf } from '../components/ui/winner'
import { roundTime } from '../public/drand'
import type { PresenterStatus } from './channel'
import type { PublicIndex, PublicResult, PublicRound } from '../public/publicApi'
import { type BatchKey, keyOf, type ShowState, screensOf, WINNERS_PER_SCREEN, winnersOn } from './show'

/** What one screen of the presenter window says, worked out from the public state. */
export type View =
  | { kind: 'loading' }
  | {
      kind: 'between'
      eyebrow: string
      headline: string
      /** The batch that comes next, not locked in yet; ``null`` before the event has rounds. */
      next: NextBatch | null
    }
  /** Every round has its winners: the thank-you screen. */
  | { kind: 'done'; winners: number; rounds: number }
  | (OnStage & {
      kind: 'countdown'
      eyebrow: string
      /** The drand round it's locked in to. */
      drand: number
      revealAt: number
      held: boolean
      /** The batch's commitment hash, whole. */
      commitment: string
    })
  | (OnStage & {
      kind: 'winners'
      eyebrow: string
      /** This screen's winners, with their labels; a redraw's replacement is marked. */
      winners: ProjectorWinnerData[]
      /** The first winner on screen, by position in the batch. */
      from: number
      /** Every winner the bowl has lifted by this screen, in the locked-in order: those of the
       * screens before it too, so stepping on lifts only the new ones. */
      lifted: string[]
      /** Winners still to come on later screens (whole-batch mode); 0 otherwise. */
      later: number
      replay: string
      /** The drand round it was revealed with. */
      drand: number | null
      /** The newest redraw whose replacement is on this screen, on its own line under the heading:
       * "GB-0009 replaces GB-0002". */
      redraw: string | null
      /** The batch's commitment hash, whole. */
      commitment: string
      /** How the batch is shown: one at a time, up to three in a row, or the 5 × 2 grid. */
      layout: WinnerLayout
    })
  | (OnStage & { kind: 'void'; eyebrow: string; why: string | null })

/** The next batch, before it's locked in: "Next: Batch 4 · 3 winners · not locked in yet". */
export type NextBatch = { round: number; batch: number; winners: number }

/** The batch a screen is about, for the bowl and its count. */
export type OnStage = {
  round: number
  batch: number
  /** How many entries its pool holds (its commitment's ``poolSize``), if the result says. */
  poolSize: number | null
  /** Redraws in it so far: each leaves another entry out. */
  replaced: number
  /** Its bowl: the same from lock-in to reveal, new when it's locked in again after a void. */
  drawKey: string
}

export type ViewInput = {
  index: PublicIndex | null
  results: Record<string, PublicResult>
  show: ShowState
  modeOf: (round: number) => RevealMode
  labels: Record<string, string>
  /** The operator pressed Finish the draw: the thank-you screen, whatever was up. */
  finished?: boolean
}

export type Shown = {
  view: View
  /** How many screens the batch on screen has: what Next steps through. */
  screens: number
  showing: PresenterStatus['showing']
  /** Whether Next does anything: on a batch of winners it always does (another screen, a batch
   * waiting, or "between draws" with the QR code); on a countdown or a void it doesn't. */
  more: boolean
  /** Where the show stands, for the control bar: "Screen 2 of 3", "Before round 1"… */
  position: string
  /** Whether the bar offers what comes next (draw, start a round, finish) in place of Next:
   * between draws, on a void, and on a batch's last screen with nothing waiting. */
  last: boolean
}

export function viewOf({ index, results, show, modeOf, labels, finished = false }: ViewInput): Shown {
  const loading: Shown = { view: { kind: 'loading' }, screens: 1, showing: null, more: false, position: '', last: false }
  if (!index) return loading
  const latest = latestResults(index, results)
  if (finished) return { ...still(done(index.rounds, latest)), last: false }
  if (!show.current) return still(between(index.rounds, latest))
  const result = latest.get(show.current)
  if (!result) return loading

  const round = index.rounds.find((r) => r.round === result.round)
  const roundLine = round?.prize ? `Round ${result.round} · ${round.prize}` : `Round ${result.round}`
  const of = round ? Math.ceil(round.winners / round.batchSize) : null
  const batchLine = of ? `Batch ${result.batch} of ${of}` : `Batch ${result.batch}`
  const onStage: OnStage = {
    round: result.round,
    batch: result.batch,
    poolSize: result.commitment.poolSize ?? null,
    replaced: result.replacements.length,
    drawKey: result.commitmentHash,
  }

  if (result.status === 'COMMITTED') {
    const view: View = {
      ...onStage,
      kind: 'countdown',
      eyebrow: `${roundLine} · ${batchLine}`,
      drand: result.commitment.beaconRound,
      revealAt: roundTime(result.commitment.beaconRound),
      held: round?.liveView === false,
      commitment: result.commitmentHash,
    }
    // Nothing to step through yet, so the console offers no Next.
    return { view, screens: 1, showing: null, more: false, position: '', last: false }
  }

  if (result.status === 'VOIDED') {
    const why = isLateNumber(result.voidReason) ? LATE_NUMBER_REASONS[result.voidReason as string] : null
    const view: View = { ...onStage, kind: 'void', eyebrow: `${roundLine} · ${batchLine}`, why }
    return { view, screens: 1, showing: null, more: false, position: `Round ${result.round} · batch ${result.batch} set aside`, last: true }
  }

  const mode = modeOf(result.round)
  const total = result.winners.length
  const screens = screensOf(total, mode)
  const step = Math.min(show.step, screens - 1)
  const { from, to } = winnersOn(total, mode, step)
  let eyebrow: string
  if (mode === 'one') eyebrow = `${roundLine} · Batch ${result.batch} · Winner ${step + 1} of ${total}`
  else if (total > WINNERS_PER_SCREEN) eyebrow = `${roundLine} · Batch ${result.batch} · Winners ${from + 1}–${to} of ${total}`
  else eyebrow = `${roundLine} · ${batchLine} · ${total === 1 ? '1 winner' : `${total} winners`}`
  const onScreen = new Set(result.winners.slice(from, to))
  // The newest redraw whose replacement stands on this screen: on another screen it would sit
  // over winners it has nothing to do with.
  const latestRedraw = result.replacements.findLast((r) => onScreen.has(r.replacedBy))
  const replacements = new Set(result.replacements.map((r) => r.replacedBy))
  const winners = result.winners.slice(from, to).map((id): ProjectorWinnerData => {
    const name = nameOf({ id, label: labels[id] })
    const winner = name ? { id, label: name } : { id }
    return replacements.has(id) ? { ...winner, redraw: true } : winner
  })
  const view: View = {
    ...onStage,
    kind: 'winners',
    eyebrow,
    winners,
    from,
    lifted: result.winners.slice(0, to),
    later: mode === 'batch' ? total - to : 0,
    replay: `${show.current}/${result.seq}/${mode}/${step}`,
    drand: result.beacon?.round ?? null,
    redraw: latestRedraw ? `${latestRedraw.replacedBy} replaces ${latestRedraw.entryId}` : null,
    commitment: result.commitmentHash,
    layout: winnerLayout(winners.length, mode === 'one'),
  }
  const showing = { round: result.round, batch: result.batch, shown: mode === 'one' ? step + 1 : to, total }
  const onLast = step === screens - 1
  const position = `${mode === 'one' ? 'Winner' : 'Screen'} ${step + 1} of ${screens}${onLast ? ` · all ${total} shown` : ''}`
  // Past the last screen and with nothing waiting, Next goes to "between draws" (the QR code).
  return { view, screens, showing, more: true, position, last: onLast && show.queue.length === 0 }
}

/** Each batch's newest public result. A batch voided and locked in again keeps its number, so
 * the later commitment wins. */
function latestResults(index: PublicIndex, results: Record<string, PublicResult>): Map<BatchKey, PublicResult> {
  const latest = new Map<BatchKey, PublicResult>()
  for (const batch of index.batches) {
    const result = results[batch.result]
    if (result) latest.set(keyOf(batch), result)
    else latest.delete(keyOf(batch))
  }
  return latest
}

/** A screen with nothing to step through: between draws, or the thank-you screen. */
function still({ view, position }: { view: View; position: string }): Shown {
  return { view, screens: 1, showing: null, more: false, position, last: view.kind === 'between' }
}

/** Winners revealed so far in each round, counting each batch's newest result. */
function drawnByRound(latest: Map<BatchKey, PublicResult>): Map<number, number> {
  const drawn = new Map<number, number>()
  for (const result of latest.values()) {
    if (result.status === 'REVEALED') drawn.set(result.round, (drawn.get(result.round) ?? 0) + result.winners.length)
  }
  return drawn
}

/** 5.1 before a round starts; once every round is drawn, the thank-you screen. */
function between(rounds: PublicRound[], latest: Map<BatchKey, PublicResult>): { view: View; position: string } {
  const drawn = drawnByRound(latest)
  const next = rounds.find((round) => (drawn.get(round.round) ?? 0) < round.winners)
  if (!next) {
    if (rounds.length > 0) return done(rounds, latest)
    return { view: { kind: 'between', eyebrow: '', headline: 'Starts in a moment', next: null }, position: '' }
  }
  const eyebrow = next.prize ? `Round ${next.round} · ${next.prize}` : `Round ${next.round}`
  const at = rounds.indexOf(next)
  const before = at > 0 ? rounds[at - 1] : undefined
  const so = drawn.get(next.round) ?? 0
  let position = `Before round ${next.round}`
  if (so > 0) position = `Round ${next.round} · ${so} of ${plural(next.winners, 'winner')} drawn`
  else if (before) position = `Round ${before.round} done · ${plural(before.winners, 'winner')}`
  const batch = batchesDrawn(next.round, latest) + 1
  const view: View = {
    kind: 'between',
    eyebrow,
    headline: 'Starts in a moment',
    next: { round: next.round, batch, winners: nextBatchWinners({ batchSize: next.batchSize, winners: next.winners, drawn: so }) },
  }
  return { view, position }
}

/** How many of the round's batches are drawn: revealed, counting each batch's newest result. */
function batchesDrawn(round: number, latest: Map<BatchKey, PublicResult>): number {
  return [...latest.values()].filter((result) => result.round === round && result.status === 'REVEALED').length
}

function done(rounds: PublicRound[], latest: Map<BatchKey, PublicResult>): { view: View; position: string } {
  const winners = [...drawnByRound(latest).values()].reduce((sum, n) => sum + n, 0)
  return { view: { kind: 'done', winners, rounds: rounds.length }, position: 'All rounds done' }
}

export const plural = (n: number, word: string) => `${n.toLocaleString('en')} ${n === 1 ? word : `${word}s`}`
