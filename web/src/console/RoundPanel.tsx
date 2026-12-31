import { type ReactNode, useId, useMemo } from 'react'

import type { Batch, RevealMode, RoundState } from '../api'
import { type BatchBowl, useBatchBowl } from '../components/bowl/useBatchBowl'
import { batchPool, bowlCountFor, nextBatchOf, poolShortfall } from '../components/draw/rules'
import { type Shortfall, shortfallWords } from '../components/draw/words'
import { CheckIcon, LockIcon, RedrawIcon, VerifiedIcon, WarningIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { SegmentedControl } from '../components/ui/SegmentedControl'
import { counted } from '../lib/counts'
import { useDue } from '../lib/time'
import type { PresenterStatus } from '../presenter/channel'
import { formatRound } from '../public/drand'
import { REVEAL_OPTIONS } from '../setup/reveal'
import { oversizedWords, unstartedOversized } from '../setup/rounds'
import type { Theme } from '../theme/theme'

import { BatchTable, BlockedBody, ReadyBody, ResultBody, WaitingBody } from './BatchViews'
import { canDraw, type PreDrawCheckState, usePreDrawCheck } from './checks'
import { DrawCard } from './DrawCard'
import { PreDrawCheck } from './PreDrawCheck'
import { alternatesLeft, batchesIn, isComplete, latestBatch } from './progress'

const PROJECTOR_THEMES: { value: Theme; label: string }[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
]

const PROJECTOR_THEME_HELP: Record<Theme, string> = {
  dark: 'Dark suits a dim room. Pick Light if the room is bright.',
  light: 'Light suits a bright room. Each winner shows on its own bright tile.',
}

const REVEAL_HELP: Record<RevealMode, string> = {
  batch: 'Up to 10 winners per screen; press Next for more.',
  one: 'One winner per screen; press Next for each.',
}

export type PanelProps = {
  eventId: string
  round: RoundState
  current: RoundState | undefined
  /** The size of the locked-in list. */
  entries: number
  mode: RevealMode
  onMode: (mode: RevealMode) => void
  /** The projector's colours, apart from the operator's own theme. */
  projectorTheme: Theme
  onProjectorTheme: (theme: Theme) => void
  lockedAt: number | undefined
  presenter: PresenterStatus | null
  onPresenterNext: () => void
  drawing: boolean
  failure: string | null
  onDraw: () => void
  /** Redraw a winner of the newest batch, this one first in the dialog. */
  onRedraw: (entryId: string) => void
  onVoid: () => void
  onNext: (number: number) => void
  /** Edit a round that hasn't started. */
  onEdit: (round: RoundState) => void
  /** The round after this one, if there is one: Next moves the console on to it. */
  nextRound: RoundState | undefined
  /** Whether the round's latest batch is the event's newest, so it can still be redrawn or voided. */
  amendable: boolean
  /** Whether the console's live connection is down (screen 4.7). */
  offline: boolean
  /** Whether the latest batch was locked in again after its random number came late (screen 4.6). */
  relocked: boolean
  /** The title's level: the console page's own heading, or a level below where the panel is shown
   * inside another page (the /design preview, which has its own h1). */
  titleAs?: 'h1' | 'h3'
}

/** The round on screen: its heading, the pre-draw check before its first batch, then the draw card
 * (the bowl beside the batch, mounted once, so the first lock-in doesn't refill it) and every batch
 * so far. */
export function RoundPanel(props: PanelProps) {
  const { eventId, round, current, drawing, failure, onDraw } = props
  const batches = batchesIn(round)
  const about = [
    `${counted(round.batch_size, 'winner', 'winners')} per batch`,
    counted(batches, 'batch', 'batches'),
    round.prior_winners === 'EXCLUDE' ? 'earlier winners left out' : 'earlier winners can win again',
  ]
  if (!isComplete(round)) about.push(`${counted(round.eligible, 'entry', 'entries')} can win`)
  const first = round.number === current?.number && round.batches.length === 0
  const latest = latestBatch(round)
  const due = useDue(latest?.status === 'COMMITTED' ? Date.parse(latest.reveal_at) : null)
  const draw = useRoundBowl(round, due)
  const count = bowlCountFor(round, props.entries, latest, draw.landed)
  const check = usePreDrawCheck(eventId, first)
  // Only for the first batch's card; DrawingBody works out its own.
  const oversized = unstartedOversized(round, props.entries)
  const shortfall = poolShortfall(round)
  const reasonId = useId()
  const Title = props.titleAs ?? 'h1'

  return (
    <>
      {/* One live region, always present, with a short line per change: not the ticking clock. */}
      <p className="visually-hidden" role="status">
        {announcement(!props.offline, latest, draw.landed)}
      </p>
      <div className="console__heading">
        <Title className="heading-1">
          Round {round.number} · {round.prize}
        </Title>
        <p className="muted">{about.join(' · ')}</p>
      </div>
      {!first && <ProjectorOptions {...props} />}
      <FailureAlert failure={failure} />
      <DrawCard
        bowl={draw.bowl}
        count={count}
        focusKey={first ? `${round.number}:ready` : `${round.number}:${latest?.commitment_hash ?? ''}:${latest?.status ?? ''}`}
        lockedIn={latest?.status === 'COMMITTED' ? latest.commitment_hash : null}
      >
        {first ? (
          <ReadyBody round={round}>
            <CardActions
              primary={
                <Button
                  size="large"
                  disabled={check.running || drawing || !canDraw(check.results) || oversized !== null || shortfall !== null}
                  aria-busy={drawing || undefined}
                  aria-describedby={oversized || shortfall ? reasonId : undefined}
                  onClick={onDraw}
                >
                  <LockIcon size={20} />
                  Lock in and draw batch 1
                </Button>
              }
              reason={
                oversized ? (
                  <LockInReason
                    id={reasonId}
                    action={
                      <Button variant="ghost" size="small" onClick={() => props.onEdit(round)}>
                        Edit round {oversized.number}
                      </Button>
                    }
                  >
                    {oversizedWords(oversized)}
                  </LockInReason>
                ) : (
                  <ShortfallReason id={reasonId} round={round.number} shortfall={shortfall} />
                )
              }
            >
              <CheckNote check={check} />
            </CardActions>
          </ReadyBody>
        ) : (
          <DrawingBody {...props} draw={draw} />
        )}
      </DrawCard>
      {/* The card comes first, so it's in view on opening; the checks and options follow it. */}
      {first ? <FirstBatchChecks {...props} check={check} /> : <DrawingNotes {...props} due={due} />}
    </>
  )
}

const NO_WINNERS: readonly string[] = []

/** The live region's line for the batch: locked in, set aside, or drawn, read out only once its
 * ``landed`` winners are all in their rows, so it never names a winner before it appears. */
function announcement(connected: boolean, latest: Batch | undefined, landed: number): string {
  if (!connected) return 'Connection lost. Reconnecting.'
  if (!latest) return ''
  if (latest.status === 'COMMITTED') {
    return `Batch ${latest.batch} locked in. Waiting for public random number #${formatRound(latest.beacon_round)}, published in a few seconds.`
  }
  if (latest.status === 'VOIDED') return `Set aside: batch ${latest.batch}.`
  if (landed < latest.winners.length) return `Batch ${latest.batch}: the public random number is in.`
  const winners = latest.winners.map((winner) => winner.id).join(', ')
  return `Batch ${latest.batch} drawn: ${winners}.`
}

/** The bowl beside the round's newest batch, or before it, the round's next. */
function useRoundBowl(round: RoundState, due: boolean): BatchBowl {
  const latest = latestBatch(round)
  const winners = useMemo(
    () => (latest?.status === 'REVEALED' ? latest.winners.map((winner) => winner.id) : NO_WINNERS),
    [latest],
  )
  return useBatchBowl({
    drawKey: latest?.commitment_hash ?? `round-${round.number}`,
    status: latest?.status ?? null,
    due,
    pool: batchPool(round, latest),
    winners,
    replay: false,
  })
}

function RevealModePicker({ mode, onMode }: { mode: RevealMode; onMode: (mode: RevealMode) => void }) {
  return (
    <div className="console-option">
      <span className="console-option__label" aria-hidden="true">
        Reveal on the projector
      </span>
      <SegmentedControl<RevealMode> label="Reveal on the projector" options={REVEAL_OPTIONS} value={mode} onChange={onMode} />
      <span className="small muted">{REVEAL_HELP[mode]}</span>
    </div>
  )
}

function ProjectorThemePicker({ theme, onTheme }: { theme: Theme; onTheme: (theme: Theme) => void }) {
  return (
    <div className="console-option">
      <span className="console-option__label" aria-hidden="true">
        Projector colours
      </span>
      <SegmentedControl<Theme> label="Projector colours" options={PROJECTOR_THEMES} value={theme} onChange={onTheme} />
      <span className="small muted">{PROJECTOR_THEME_HELP[theme]}</span>
    </div>
  )
}

/** The projector's options, colours then reveal: in every round state, so the colours can change
 * mid-round when the room's light does. Only a message to the presenter window; nothing is drawn or
 * logged. */
function ProjectorOptions({ mode, onMode, projectorTheme, onProjectorTheme }: PanelProps) {
  return (
    <div className="console__options">
      <ProjectorThemePicker theme={projectorTheme} onTheme={onProjectorTheme} />
      <RevealModePicker mode={mode} onMode={onMode} />
    </div>
  )
}

/** Beside the first lock-in, while the pre-draw check (under the card) holds it back. */
function CheckNote({ check }: { check: PreDrawCheckState }) {
  if (check.running) return <p className="small muted">Running the pre-draw check below…</p>
  if (!canDraw(check.results)) return <p className="small muted">The pre-draw check below has to pass first.</p>
  return null
}

/** Why the lock-in beside it is off, as its description (``id``): next to the button, so on a narrow
 * screen it sits in the bar along the foot with it. ``action`` is the way to fix it, if there's one. */
function LockInReason({ id, action, children }: { id: string; action?: ReactNode; children: ReactNode }) {
  return (
    <p className="draw-card__reason" role="status">
      <WarningIcon />
      <span id={id}>{children}</span>
      {action}
    </p>
  )
}

/** For a lock-in the round can't make: redraws left it too few entries for its next batch, and the
 * server would refuse it. */
function ShortfallReason({ id, round, shortfall }: { id: string; round: number; shortfall: Shortfall | null }) {
  return shortfall && <LockInReason id={id}>{shortfallWords(round, shortfall)}</LockInReason>
}

function FailureAlert({ failure }: { failure: string | null }) {
  return failure ? (
    <p role="alert" className="alert">
      {failure}
    </p>
  ) : null
}

/** The draw card's actions: the primary one (on a narrow screen, in a bar along the foot of the
 * screen) with the ``reason`` it's off, if it is, and the rest beside it. */
function CardActions({ primary, reason, children }: { primary: ReactNode; reason?: ReactNode; children?: ReactNode }) {
  return (
    <div className="draw-card__actions">
      {primary && (
        <div className="draw-card__primary">
          {primary}
          {reason}
        </div>
      )}
      {children}
    </div>
  )
}

/** Screen 4.1: the pre-draw check before a round's first batch, and the projector's options, under
 * the card, which locks it in once the checks pass. */
function FirstBatchChecks(props: PanelProps & { check: PreDrawCheckState }) {
  const { check } = props
  return (
    <>
      <div className="console__checks">
        <p className="muted">
          Before the first batch, we check that everything can reach everything else. There is no offline mode, so this
          matters.
        </p>
        <PreDrawCheck results={check.results} />
        <Button variant="ghost" size="small" disabled={check.running} onClick={check.run}>
          <RedrawIcon />
          Run the checks again
        </Button>
      </div>
      <ProjectorOptions {...props} />
    </>
  )
}

/** Screens 4.2–4.7: the card's body while drawing the round's batches. It shows the newest batch:
 * ready to lock in, waiting for its random number, or drawn, with what can be done next. */
function DrawingBody(props: PanelProps & { draw: BatchBowl }) {
  const { round, current, lockedAt, presenter, drawing, draw } = props
  const latest = latestBatch(round)
  const waiting = latest?.status === 'COMMITTED' ? latest : undefined
  const revealed = latest?.status === 'REVEALED' ? latest : undefined
  const complete = isComplete(round)
  // The round is complete once its last winners are in their rows: until then the rows are still
  // filling, so neither the completion nor Next says so ahead of them.
  const finished = complete && revealed !== undefined && draw.landed >= revealed.winners.length
  const blocked = !complete && current !== undefined && round.number !== current.number ? current : undefined
  const reasonId = useId()

  if (blocked) return <BlockedBody round={round} current={blocked} />

  if (waiting) {
    return (
      <WaitingBody batch={waiting} lockedAt={lockedAt} again={props.relocked}>
        <CardActions
          primary={
            <Button size="large" disabled aria-busy="true">
              <LockIcon size={20} />
              Drawing batch {waiting.batch}…
            </Button>
          }
        />
      </WaitingBody>
    )
  }

  const shortfall = poolShortfall(round)
  const lockIn = (
    <Button
      size="large"
      disabled={drawing || shortfall !== null}
      aria-busy={drawing || undefined}
      aria-describedby={shortfall ? reasonId : undefined}
      onClick={props.onDraw}
    >
      <LockIcon size={20} />
      Lock in and draw batch {nextBatchOf(round)}
    </Button>
  )
  const lockInReason = <ShortfallReason id={reasonId} round={round.number} shortfall={shortfall} />
  if (!revealed) {
    return (
      <ReadyBody round={round} setAside={latest?.status === 'VOIDED' ? latest : undefined}>
        <CardActions primary={lockIn} reason={lockInReason} />
      </ReadyBody>
    )
  }
  return (
    <ResultBody
      eventId={props.eventId}
      batch={revealed}
      draw={draw}
      reservesLeft={props.amendable ? alternatesLeft(revealed, round.alternates) : null}
      held={!round.live_view && !complete}
      presenter={presenter}
      onPresenterNext={props.onPresenterNext}
      onRedraw={props.onRedraw}
    >
      {finished && (
        <p className="draw-card__complete">
          <strong>Round {round.number} complete.</strong> {counted(round.winners, 'winner', 'winners')} drawn. The public
          record has every batch.
        </p>
      )}
      {/* Not a primary action, so on a narrow screen there's no bar along the foot for it. */}
      {finished && props.nextRound === undefined && (
        <p className="console__done">
          <VerifiedIcon size={20} />
          Every round is drawn.
        </p>
      )}
      <CardActions
        primary={complete ? finished && props.nextRound && <NextRoundButton next={props.nextRound} onNext={props.onNext} /> : lockIn}
        reason={!complete && lockInReason}
      />
    </ResultBody>
  )
}

/** Once the round is complete, on to the next one. */
function NextRoundButton({ next, onNext }: { next: RoundState; onNext: (number: number) => void }) {
  return (
    <Button size="large" onClick={() => onNext(next.number)}>
      <CheckIcon />
      Next: Round {next.number} · {next.prize}
    </Button>
  )
}

/** Whether the round's newest batch can still be voided: it's the event's newest, not set aside
 * already, and not past the moment its random number is due (``due``), when the server reveals it. */
function canVoid(round: RoundState, amendable: boolean, due: boolean): boolean {
  const latest = latestBatch(round)
  return latest !== undefined && latest.status !== 'VOIDED' && amendable && !(latest.status === 'COMMITTED' && due)
}

/** After the card: the notes about a late random number or a lost connection, then every batch so
 * far, the newest with Void while it can be voided. */
function DrawingNotes({ eventId, round, relocked, offline, amendable, due, onVoid }: PanelProps & { due: boolean }) {
  const latest = latestBatch(round)
  const waiting = latest?.status === 'COMMITTED' ? latest : undefined
  return (
    <>
      {relocked && waiting && (
        <p className="callout">
          The random number didn’t arrive in time. That lock-in was set aside with nothing revealed, and Batch {waiting.batch}{' '}
          is locked in again. The public record shows both.
        </p>
      )}
      {offline && (
        <p className="console__offline">
          Connection lost. Reconnecting…{' '}
          {waiting
            ? `Nothing is lost: Batch ${waiting.batch} is still drawn when its random number arrives, and the projector keeps its own connection.`
            : 'The result of any batch the server finishes meanwhile shows when it’s back.'}
        </p>
      )}
      {round.batches.length > 0 && (
        <BatchTable eventId={eventId} round={round} onVoid={canVoid(round, amendable, due) ? onVoid : undefined} />
      )}
    </>
  )
}
