import { type ReactNode, useMemo } from 'react'

import type { RevealMode, RoundState } from '../api'
import { type BatchBowl, useBatchBowl } from '../components/bowl/useBatchBowl'
import { batchPool, bowlCountFor, nextBatchOf } from '../components/draw/rules'
import type { BowlCountData } from '../components/draw/words'
import { CheckIcon, LockIcon, RedrawIcon, VerifiedIcon, VoidIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { SegmentedControl } from '../components/ui/SegmentedControl'
import { useDue } from '../lib/time'
import type { PresenterStatus } from '../presenter/channel'
import { REVEAL_OPTIONS } from '../setup/reveal'
import type { Theme } from '../theme/theme'

import { BatchTable, BlockedBody, ReadyBody, ResultBody, WaitingBody } from './BatchViews'
import { canDraw, usePreDrawCheck } from './checks'
import { DrawCard } from './DrawCard'
import { useStatusFocus } from './statusFocus'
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
  now: number
  presenter: PresenterStatus | null
  onPresenterNext: () => void
  drawing: boolean
  failure: string | null
  onDraw: () => void
  /** Redraw a winner of the newest batch, this one first in the dialog. */
  onRedraw: (entryId: string) => void
  onVoid: () => void
  onNext: (number: number) => void
  nextRound: number | undefined
  /** Whether the round's latest batch is the event's newest, so it can still be redrawn or voided. */
  amendable: boolean
  /** Whether the console's live connection is down (screen 4.7). */
  offline: boolean
  /** Whether the latest batch was locked in again after its random number came late (screen 4.6). */
  relocked: boolean
}

/** The round on screen: its heading, the pre-draw check before its first batch, then the draw card
 * (the bowl beside the batch) and every batch so far. */
export function RoundPanel(props: PanelProps) {
  const { round, current, mode, onMode } = props
  const batches = batchesIn(round)
  const about = [
    `${round.batch_size} ${round.batch_size === 1 ? 'winner' : 'winners'} per batch`,
    `${batches} ${batches === 1 ? 'batch' : 'batches'}`,
    round.prior_winners === 'EXCLUDE' ? 'earlier winners left out' : 'earlier winners can win again',
  ]
  if (!isComplete(round)) about.push(`${round.eligible.toLocaleString('en-US')} ${round.eligible === 1 ? 'entry' : 'entries'} can win`)
  const started = round.batches.length > 0
  const first = round.number === current?.number && !started
  const latest = latestBatch(round)
  useStatusFocus(first ? `${round.number}:ready` : `${round.number}:${latest?.commitment_hash ?? ''}:${latest?.status ?? ''}`)
  const draw = useRoundBowl(round)
  const count = bowlCountFor(round, props.entries, latest, draw.landed)

  return (
    <>
      <div className="console__heading">
        <h1 className="heading-1">
          Round {round.number} · {round.prize}
        </h1>
        <p className="muted">
          {first
            ? 'Before the first batch, we check that everything can reach everything else. There is no offline mode, so this matters.'
            : about.join(' · ')}
        </p>
      </div>
      {first ? (
        <FirstBatch {...props} draw={draw} count={count} />
      ) : (
        <>
          <div className="console__options">
            <RevealModePicker mode={mode} onMode={onMode} />
          </div>
          <Drawing {...props} draw={draw} count={count} />
        </>
      )}
    </>
  )
}

const NO_WINNERS: readonly string[] = []

/** The bowl beside the round's newest batch, or before it, the round's next. */
function useRoundBowl(round: RoundState): BatchBowl {
  const latest = latestBatch(round)
  const due = useDue(latest?.status === 'COMMITTED' ? Date.parse(latest.reveal_at) : null)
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

function FailureAlert({ failure }: { failure: string | null }) {
  return failure ? (
    <p role="alert" className="alert">
      {failure}
    </p>
  ) : null
}

/** The draw card's actions: the primary one (on a narrow screen, in a bar along the foot of the
 * screen) and the rest beside it. */
function CardActions({ primary, children }: { primary: ReactNode; children?: ReactNode }) {
  return (
    <div className="draw-card__actions">
      {primary && <div className="draw-card__primary">{primary}</div>}
      {children}
    </div>
  )
}

/** Screen 4.1: the pre-draw check before a round's first batch, then the card to lock it in. */
type CardProps = PanelProps & { draw: BatchBowl; count: BowlCountData }

function FirstBatch(props: CardProps) {
  const { eventId, round, draw, count, drawing, failure, onDraw, mode, onMode, projectorTheme, onProjectorTheme } = props
  const { results, running, run } = usePreDrawCheck(eventId)
  return (
    <>
      <div className="console__checks">
        <PreDrawCheck eventId={eventId} results={results} />
        <Button variant="ghost" size="small" disabled={running} onClick={run}>
          <RedrawIcon />
          Run the checks again
        </Button>
      </div>
      <div className="console__options">
        <ProjectorThemePicker theme={projectorTheme} onTheme={onProjectorTheme} />
        <RevealModePicker mode={mode} onMode={onMode} />
      </div>
      <FailureAlert failure={failure} />
      <DrawCard draw={draw} count={count}>
        <ReadyBody round={round}>
          <CardActions
            primary={
              <Button
                size="large"
                disabled={running || drawing || !canDraw(results)}
                aria-busy={drawing || undefined}
                onClick={onDraw}
              >
                <LockIcon size={20} />
                Lock in and draw batch 1
              </Button>
            }
          />
        </ReadyBody>
      </DrawCard>
    </>
  )
}

/** Screens 4.2–4.7: drawing the round's batches. The card shows the newest batch: ready to lock in,
 * waiting for its random number, or drawn, with what can be done next; the notes about a late
 * random number or a lost connection follow it, and every batch so far comes last. */
function Drawing(props: CardProps) {
  const { round, current, lockedAt, now, presenter, drawing, failure, draw, count } = props
  const latest = latestBatch(round)
  const waiting = latest?.status === 'COMMITTED' ? latest : undefined
  const revealed = latest?.status === 'REVEALED' ? latest : undefined
  const complete = isComplete(round)
  const nextBatch = nextBatchOf(round)
  const blocked = !complete && current !== undefined && round.number !== current.number ? current : undefined
  const next = props.nextRound
  const left = revealed ? alternatesLeft(revealed, round.alternates) : 0
  const voidable = latest !== undefined && latest.status !== 'VOIDED' && props.amendable && !(waiting && now >= Date.parse(waiting.reveal_at))

  const lockIn = (
    <Button size="large" disabled={drawing} aria-busy={drawing || undefined} onClick={props.onDraw}>
      <LockIcon size={20} />
      Lock in and draw batch {nextBatch}
    </Button>
  )
  const voidButton = voidable && latest && (
    <Button variant="danger-ghost" onClick={props.onVoid}>
      <VoidIcon size={20} />
      Void batch {latest.batch}
    </Button>
  )
  const finish = complete ? (
    next !== undefined ? (
      <Button size="large" onClick={() => props.onNext(next)}>
        <CheckIcon />
        Finish round {round.number}
      </Button>
    ) : (
      <p className="console__done">
        <VerifiedIcon size={20} />
        Every round is drawn.
      </p>
    )
  ) : null

  let body: ReactNode
  if (blocked) {
    body = <BlockedBody round={round} current={blocked} />
  } else if (waiting) {
    body = (
      <WaitingBody batch={waiting} lockedAt={lockedAt} now={now} again={props.relocked}>
        <CardActions
          primary={
            <Button size="large" disabled aria-busy="true">
              <LockIcon size={20} />
              Drawing batch {waiting.batch}…
            </Button>
          }
        >
          {voidButton}
        </CardActions>
      </WaitingBody>
    )
  } else if (revealed) {
    body = (
      <ResultBody
        eventId={props.eventId}
        batch={revealed}
        draw={draw}
        reservesLeft={props.amendable ? left : null}
        held={!round.live_view && !complete}
        presenter={presenter}
        onPresenterNext={props.onPresenterNext}
        onRedraw={props.onRedraw}
      >
        {complete && (
          <p className="draw-card__complete">
            <strong>Round {round.number} complete.</strong> {round.winners} {round.winners === 1 ? 'winner' : 'winners'}{' '}
            drawn. The public record has every batch.
          </p>
        )}
        <CardActions primary={complete ? finish : lockIn}>{voidButton}</CardActions>
      </ResultBody>
    )
  } else {
    body = (
      <ReadyBody round={round} setAside={latest?.status === 'VOIDED' ? latest : undefined}>
        <CardActions primary={lockIn} />
      </ReadyBody>
    )
  }

  return (
    <>
      <FailureAlert failure={failure} />
      <DrawCard draw={draw} count={count}>
        {body}
      </DrawCard>
      {props.relocked && waiting && (
        <p className="callout">
          The random number didn’t arrive in time. That lock-in was set aside with nothing revealed, and Batch {waiting.batch}{' '}
          is locked in again. The public record shows both.
        </p>
      )}
      {props.offline && (
        <p className="console__offline">
          Connection lost. Reconnecting…{' '}
          {waiting
            ? `Nothing is lost: Batch ${waiting.batch} is still drawn when its random number arrives, and the projector keeps its own connection.`
            : 'The result of any batch the server finishes meanwhile shows when it’s back.'}
        </p>
      )}
      {round.batches.length > 0 && <BatchTable eventId={props.eventId} round={round} now={now} />}
    </>
  )
}
