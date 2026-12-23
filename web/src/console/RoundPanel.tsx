import type { Batch, RevealMode, RoundState } from '../api'
import { CheckIcon, LockIcon, RedrawIcon, VerifiedIcon, VoidIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { SegmentedControl } from '../components/ui/SegmentedControl'
import type { PresenterStatus } from '../presenter/channel'
import { REVEAL_OPTIONS } from '../setup/reveal'
import type { Theme } from '../theme/theme'

import { BatchTable, CountdownCard, ResultCard } from './BatchViews'
import { canDraw, usePreDrawCheck } from './checks'
import { PreDrawCheck } from './PreDrawCheck'
import { alternatesLeft, batchesIn, counting, isComplete, latestBatch } from './progress'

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
  onRedraw: () => void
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

/** The round on screen: its heading, then the pre-draw check before its first batch, or its
 * batches once drawing has started. */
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
  const isCurrent = round.number === current?.number

  return (
    <>
      <div className="console__heading">
        <h1 className="heading-1">
          Round {round.number} · {round.prize}
        </h1>
        <p className="muted">
          {isCurrent && !started
            ? 'Before the first batch, we check that everything can reach everything else. There is no offline mode, so this matters.'
            : about.join(' · ')}
        </p>
      </div>
      {isCurrent && !started ? (
        <FirstBatch {...props} />
      ) : (
        <>
          <RevealModePicker mode={mode} onMode={onMode} />
          <Drawing {...props} />
        </>
      )}
    </>
  )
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

/** Screen 4.1: the pre-draw check before a round's first batch. */
function FirstBatch(props: PanelProps) {
  const { eventId, mode, onMode, projectorTheme, onProjectorTheme, drawing, failure, onDraw } = props
  const { results, running, run } = usePreDrawCheck(eventId)
  return (
    <>
      <PreDrawCheck eventId={eventId} results={results} />
      <ProjectorThemePicker theme={projectorTheme} onTheme={onProjectorTheme} />
      <RevealModePicker mode={mode} onMode={onMode} />
      {failure && (
        <p role="alert" className="alert">
          {failure}
        </p>
      )}
      <div className="console__actions">
        <Button disabled={running || drawing || !canDraw(results)} aria-busy={drawing || undefined} onClick={onDraw}>
          <LockIcon size={20} />
          Lock in and draw batch 1
        </Button>
        <Button variant="ghost" disabled={running} onClick={run}>
          <RedrawIcon />
          Run the checks again
        </Button>
      </div>
    </>
  )
}

/** Screens 4.2–4.7: drawing the round's batches. A drawn batch's winners come first, then what
 * can be done next; a batch waiting for its random number shows its countdown under the actions,
 * as do the notes about a late random number or a lost connection. Every batch so far comes last. */
function Drawing(props: PanelProps) {
  const { round, current, lockedAt, now, presenter, drawing, failure } = props
  const latest = latestBatch(round)
  const waiting = latest?.status === 'COMMITTED'
  const revealed = latest?.status === 'REVEALED' ? latest : undefined
  const complete = isComplete(round)
  const nextBatch = counting(round).length + 1
  const blocked = !complete && current && round.number !== current.number
  const next = props.nextRound
  const left = revealed ? alternatesLeft(revealed, round.alternates) : 0

  return (
    <>
      {failure && (
        <p role="alert" className="alert">
          {failure}
        </p>
      )}
      {revealed && (
        <ResultCard
          eventId={props.eventId}
          batch={revealed}
          held={!round.live_view && !complete}
          alternatesLeft={props.amendable ? left : null}
          presenter={presenter}
          onPresenterNext={props.onPresenterNext}
        />
      )}
      {latest?.status === 'VOIDED' && <VoidedNote batch={latest} />}
      <div className="console__actions">
        {blocked ? (
          <p className="muted">Finish round {current.number} first: rounds are drawn in order.</p>
        ) : waiting && latest ? (
          <Button disabled aria-busy="true">
            <LockIcon size={20} />
            Drawing batch {latest.batch}…
          </Button>
        ) : complete ? (
          next !== undefined ? (
            <Button onClick={() => props.onNext(next)}>
              <CheckIcon />
              Finish round {round.number}
            </Button>
          ) : (
            <p className="console__done">
              <VerifiedIcon size={20} />
              Every round is drawn.
            </p>
          )
        ) : (
          <Button disabled={drawing} aria-busy={drawing || undefined} onClick={props.onDraw}>
            <LockIcon size={20} />
            Lock in and draw batch {nextBatch}
          </Button>
        )}
        {revealed && props.amendable && (
          <Button variant="ghost" disabled={left === 0} aria-describedby={left === 0 ? 'no-alternates' : undefined} onClick={props.onRedraw}>
            <RedrawIcon />
            Redraw a no-show
          </Button>
        )}
        {latest && latest.status !== 'VOIDED' && props.amendable && !(waiting && now >= Date.parse(latest.reveal_at)) && (
          <Button variant="danger-ghost" onClick={props.onVoid}>
            <VoidIcon size={20} />
            Void batch {latest.batch}
          </Button>
        )}
      </div>
      {revealed && props.amendable && left === 0 && (
        <p id="no-alternates" className="small muted">
          Batch {revealed.batch} has no alternates left, so no one can be redrawn. Void it to draw it again.
        </p>
      )}
      {props.relocked && waiting && latest && (
        <p className="callout">
          The random number didn’t arrive in time. That lock-in was set aside with nothing revealed, and Batch {latest.batch} is
          locked in again. The audit record shows both.
        </p>
      )}
      {props.offline && (
        <p className="console__offline">
          Connection lost. Reconnecting…{' '}
          {waiting && latest
            ? `Nothing is lost: Batch ${latest.batch} is still drawn when its random number arrives, and the projector keeps its own connection.`
            : 'The result of any batch the server finishes meanwhile shows when it’s back.'}
        </p>
      )}
      {waiting && latest && <CountdownCard batch={latest} lockedAt={lockedAt} now={now} again={props.relocked} />}
      {round.batches.length > 0 && <BatchTable eventId={props.eventId} batches={round.batches} now={now} />}
    </>
  )
}

function VoidedNote({ batch }: { batch: Batch }) {
  return (
    <p className="callout">
      Batch {batch.batch} was voided{batch.void_reason ? `: ${batch.void_reason}` : ''}. It stays in the record;
      drawing again locks in a new batch to a new random number.
    </p>
  )
}
