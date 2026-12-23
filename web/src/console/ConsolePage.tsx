import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Navigate, useParams } from 'react-router'

import { ApiError, auditHead, type Batch, drawBatch, type EventSummary, getEvent, getRoundState, listRounds, type RoundState } from '../api'
import { LockIcon, PlusIcon, ProjectorIcon, VerifiedIcon } from '../components/icons'
import { EventLoadFailed, Skeleton } from '../components/PageStatus'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { TopbarActionsContext, useCrumb } from '../layouts/crumb'
import { messageOf } from '../lib/errorMessages'
import { useNow } from '../lib/time'
import { useLoaded } from '../lib/useLoaded'
import { eventPath } from '../paths'
import { openPresenter } from '../presenter/channel'
import { PlanBadge } from '../setup/PlanBadge'
import { planName } from '../setup/plan'
import { RoundEditor } from '../setup/RoundEditor'

import { DrawDialog, RedrawDialog, VoidDialog } from './dialogs'
import { counting, currentRound, latestBatch, progressOf } from './progress'
import { RoundPanel } from './RoundPanel'
import { type StreamRecord, useEventStream } from './useEventStream'
import { usePresenterLink } from './usePresenterLink'
import { useRoundStates } from './useRoundStates'
import './console.css'

/** After a batch's random number is due, how long to wait for the stream before asking. */
const LATE_RESULT_MS = 5000

/** Why the server sets a batch aside when its random number never came (see docs/product/draws.md). */
const LATE_NUMBER_REASONS = new Set(['BeaconUnavailable', 'BeaconSignatureInvalid'])

type Loaded = { event: EventSummary; rounds: RoundState[]; head: number }

/** Screens 4.1–4.5: where the operator draws the event's batches, round by round. */
export function ConsolePage() {
  const { eventId = '' } = useParams()
  const load = useCallback(async (): Promise<Loaded> => {
    // The head first: the stream starts after it, so nothing committed while loading is missed.
    const head = await auditHead(eventId)
    const [event, rounds] = await Promise.all([getEvent(eventId), listRounds(eventId)])
    const states = await Promise.all(rounds.map((round) => getRoundState(eventId, round.number)))
    return { event, rounds: states, head: head.seq }
  }, [eventId])
  const { value: loaded, failed, error } = useLoaded(load)
  useCrumb(loaded?.event.name)

  if (failed) return <EventLoadFailed error={error} />
  if (!loaded) return <ConsoleLoading />
  if (loaded.event.frozen_at === null) return <Navigate to={eventPath(eventId)} replace />
  return <Console eventId={eventId} initial={loaded} />
}

function Console({ eventId, initial }: { eventId: string; initial: Loaded }) {
  const { event, head } = initial
  const { rounds, applyRound, reloadRound, reloadAll } = useRoundStates(eventId, initial.rounds)
  // The round on screen: the one being drawn, until the operator moves on ("Finish round"), so
  // a round's last batch stays in view once it's drawn.
  const [selected, setSelected] = useState<number | null>(
    () => (currentRound(initial.rounds) ?? initial.rounds.at(-1))?.number ?? null,
  )
  const [lockedAt, setLockedAt] = useState<Record<string, number>>({})
  const [dialog, setDialog] = useState<'draw' | 'redraw' | 'void' | 'add' | null>(null)
  // The round whose settings are being changed; only a round with no batch yet (#90).
  const [editing, setEditing] = useState<RoundState | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [drawing, setDrawing] = useState(false)
  const presenterLink = usePresenterLink(eventId)
  const actionsSlot = useContext(TopbarActionsContext)

  const current = currentRound(rounds)
  const shown = rounds.find((round) => round.number === (selected ?? current?.number)) ?? rounds.at(-1)

  const { nudge } = presenterLink
  const onRecord = useCallback(
    (record: StreamRecord) => {
      const changed = (record.payload.event as { round?: number } | undefined)?.round
      if (record.type === 'draw.commit' && typeof changed === 'number') {
        const batch = (record.payload.event as { batch?: number }).batch
        setLockedAt((all) => ({ ...all, [`${changed}/${batch}`]: Date.parse(record.at) }))
        // A batch locked in elsewhere (the presenter's bar, another console) brings its round up
        // here, so this screen follows the draw rather than offer a round that's behind it.
        setSelected(changed)
      }
      if (record.type.startsWith('draw.') && typeof changed === 'number') void reloadRound(changed)
      else void reloadAll()
      nudge()
    },
    [reloadRound, reloadAll, nudge],
  )
  const connected = useEventStream(eventId, head, onRecord, () => void reloadAll())

  const latest = shown ? latestBatch(shown) : undefined
  const waiting = latest?.status === 'COMMITTED'
  const now = useNow(rounds.some((round) => latestBatch(round)?.status === 'COMMITTED'))

  // If the result is late (a dropped stream), ask for it rather than wait for the reconnect.
  const late = waiting && latest ? now - Date.parse(latest.reveal_at) > LATE_RESULT_MS : false
  useLateResultPoll(late ? shown?.number : undefined, reloadRound)

  /** Locks in the round's next batch, naming it so a screen that drew it first wins (409
   * ``batch_already_drawn``: that batch stands, so it's shown, not an error). True when this
   * console locked it in. */
  const draw = async (round: RoundState): Promise<boolean> => {
    setDrawing(true)
    setFailure(null)
    try {
      const batch = await drawBatch(eventId, round.number, counting(round).length + 1)
      setLockedAt((all) => ({ ...all, [`${batch.round}/${batch.batch}`]: Date.now() }))
      await reloadRound(round.number)
      return true
    } catch (error) {
      if (error instanceof ApiError && error.code === 'batch_already_drawn') await reloadRound(round.number)
      else setFailure(messageOf(error))
      return false
    } finally {
      setDrawing(false)
    }
  }

  // Redraws and voids apply to the event's newest batch only: once the next one is locked in,
  // the one before stands.
  const newest = rounds.flatMap((round) => round.batches).at(-1)
  const amendable = latest !== undefined && newest !== undefined && latest.round === newest.round && latest.batch === newest.batch

  const relocked = useRelockAfterLateNumber(latest, amendable, () => (shown ? draw(shown) : Promise.resolve(false)))

  const voids = rounds.reduce((sum, round) => sum + round.batches.filter((b) => b.status === 'VOIDED').length, 0)
  const nextNumber = (rounds.at(-1)?.number ?? 0) + 1
  // At the plan's round limit, Add round says so up front rather than fail on Save.
  const atRoundLimit = event.limits.rounds !== null && rounds.length >= event.limits.rounds

  return (
    <div className="console">
      {actionsSlot &&
        createPortal(
          <>
            <PlanBadge event={event} withLimit />
            <Button variant="secondary" size="small" onClick={() => openPresenter(eventId)}>
              <ProjectorIcon />
              Open presenter window
            </Button>
          </>,
          actionsSlot,
        )}
      <nav className="console__rounds" aria-labelledby="rounds-heading">
        <h2 id="rounds-heading" className="label muted">
          Rounds
        </h2>
        <ul>
          {rounds.map((round) => (
            <li key={round.number} className="round-item">
              <button
                type="button"
                className="round-link"
                aria-current={round.number === shown?.number ? 'true' : undefined}
                onClick={() => setSelected(round.number)}
              >
                <span className="round-link__name">
                  Round {round.number} · {round.prize}
                </span>
                <RoundProgressLine round={round} current={current} />
              </button>
              {round.batches.length === 0 && (
                <button
                  type="button"
                  className="round-item__edit"
                  aria-label={`Edit round ${round.number}`}
                  onClick={() => setEditing(round)}
                >
                  Edit
                </button>
              )}
            </li>
          ))}
        </ul>
        <Button variant="ghost" size="small" onClick={() => setDialog('add')}>
          <PlusIcon />
          Add round
        </Button>
        {atRoundLimit && (
          <p className="small muted">
            {planName(event)} covers up to {event.limits.rounds} rounds.
          </p>
        )}
      </nav>

      <main className="console__main">
        {/* One live region, always present, with a short line per change: not the ticking clock. */}
        <p className="visually-hidden" role="status">
          {announcement(connected, latest)}
        </p>
        {shown ? (
          <RoundPanel
            eventId={eventId}
            round={shown}
            current={current}
            mode={presenterLink.modes[shown.number] ?? shown.reveal_mode}
            onMode={(mode) => presenterLink.changeMode(shown.number, mode)}
            projectorTheme={presenterLink.projectorTheme}
            onProjectorTheme={presenterLink.changeProjectorTheme}
            lockedAt={latest ? lockedAt[`${latest.round}/${latest.batch}`] : undefined}
            now={now}
            presenter={presenterLink.presenter}
            onPresenterNext={presenterLink.next}
            drawing={drawing}
            failure={failure}
            onDraw={() => setDialog('draw')}
            onRedraw={() => setDialog('redraw')}
            onVoid={() => setDialog('void')}
            onNext={(number) => setSelected(number)}
            nextRound={rounds.find((round) => round.number > shown.number)?.number}
            amendable={amendable}
            offline={!connected}
            relocked={latest !== undefined && relocked === `${latest.round}/${latest.batch}`}
          />
        ) : (
          <div className="console__empty">
            <h1 className="heading-1">No rounds yet</h1>
            <p className="muted">Add a round to start drawing.</p>
          </div>
        )}
      </main>

      {dialog === 'draw' && shown && (
        <DrawDialog
          round={shown}
          mode={presenterLink.modes[shown.number] ?? shown.reveal_mode}
          entries={event.entry_count}
          onDraw={() => {
            setDialog(null)
            void draw(shown)
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'redraw' && latest && (
        <RedrawDialog
          eventId={eventId}
          batch={latest}
          onDone={(state) => {
            applyRound(state)
            setDialog(null)
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'void' && latest && (
        <VoidDialog
          eventId={eventId}
          batch={latest}
          voids={voids}
          onDone={(state) => {
            applyRound(state)
            setDialog(null)
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {editing && (
        <Dialog title={`Edit round ${editing.number}`} onClose={() => setEditing(null)}>
          {/* A draw started meanwhile makes the server refuse (409); the editor shows why, and
              the stream reloads the round, which drops its Edit. */}
          <RoundEditor
            eventId={eventId}
            number={editing.number}
            initial={editing}
            onSaved={() => {
              setEditing(null)
              void reloadAll()
            }}
            onCancel={() => setEditing(null)}
          />
        </Dialog>
      )}
      {dialog === 'add' && atRoundLimit && (
        <Dialog title="Add a round" icon={<PlusIcon size={24} />} onClose={() => setDialog(null)}>
          {/* The console only runs locked events, and a locked event's plan can't change (the
              server refuses), so there's nothing to buy here: it explains, for owner and operator. */}
          <p>
            {planName(event)} covers up to {event.limits.rounds} rounds, and an event’s plan can’t change once its list
            is locked in.
          </p>
          <div className="dialog__actions">
            <Button variant="ghost" onClick={() => setDialog(null)}>
              Close
            </Button>
          </div>
        </Dialog>
      )}
      {dialog === 'add' && !atRoundLimit && (
        <Dialog title="Add a round" icon={<PlusIcon size={24} />} onClose={() => setDialog(null)}>
          <RoundEditor
            eventId={eventId}
            number={nextNumber}
            onSaved={() => {
              setDialog(null)
              void reloadAll()
            }}
            onCancel={() => setDialog(null)}
          />
        </Dialog>
      )}
    </div>
  )
}

function announcement(connected: boolean, latest: Batch | undefined): string {
  if (!connected) return 'Connection lost. Reconnecting.'
  if (!latest) return ''
  if (latest.status === 'COMMITTED') return `Batch ${latest.batch} locked in. Waiting for its random number.`
  if (latest.status === 'VOIDED') return `Batch ${latest.batch} voided.`
  const winners = latest.winners.map((winner) => winner.id).join(', ')
  return `Batch ${latest.batch} drawn: ${winners}.`
}

function RoundProgressLine({ round, current }: { round: RoundState; current: RoundState | undefined }) {
  const progress = progressOf(round, current)
  switch (progress.kind) {
    case 'complete':
      return (
        <span className="round-link__status round-link__status--done">
          <VerifiedIcon />
          {progress.winners} {progress.winners === 1 ? 'winner' : 'winners'} · checked
        </span>
      )
    case 'drawing':
    case 'drawn':
      return (
        <span className="round-link__status round-link__status--active">
          <LockIcon />
          Batch {progress.batch} of {progress.of} · {progress.kind}
        </span>
      )
    case 'ready':
      return (
        <span className="round-link__status round-link__status--active">
          <LockIcon />
          Ready · {progress.of} {progress.of === 1 ? 'batch' : 'batches'}
        </span>
      )
    default:
      return <span className="round-link__status">Not started</span>
  }
}

/** While ``round``'s result is late, asks for it now and then every ``LATE_RESULT_MS``. */
function useLateResultPoll(round: number | undefined, reloadRound: (number: number) => Promise<void>) {
  useEffect(() => {
    if (round === undefined) return
    const ask = () => void reloadRound(round)
    const first = setTimeout(ask, 0)
    const timer = setInterval(ask, LATE_RESULT_MS)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [round, reloadRound])
}

/** Screen 4.6: when a batch's random number never came, the server sets the batch aside (voids
 * it, nothing revealed), and the console locks it in again at once. Only for a batch this
 * console saw waiting (never an old one found on opening the page), and once per batch, so a
 * long drand outage can't loop it. Returns the batch ("round/batch") locked in again, once that
 * lock-in succeeded, for the note that says so. */
function useRelockAfterLateNumber(
  latest: Batch | undefined,
  amendable: boolean,
  relock: () => Promise<boolean>,
): string | null {
  const [relocked, setRelocked] = useState<string | null>(null)
  const seenWaiting = useRef(new Set<string>())
  const tried = useRef(new Set<string>())
  const key = latest ? `${latest.round}/${latest.batch}` : ''
  const late = latest?.status === 'VOIDED' && amendable && LATE_NUMBER_REASONS.has(latest.void_reason ?? '')
  useEffect(() => {
    if (latest?.status === 'COMMITTED') seenWaiting.current.add(key)
    if (!late || !seenWaiting.current.has(key) || tried.current.has(key)) return
    tried.current.add(key)
    void relock().then((locked) => locked && setRelocked(key))
  }, [latest, late, key, relock])
  return relocked
}

/** Screen 4.8: the console's shape, with placeholders where the rounds and the panel will be. */
function ConsoleLoading() {
  return (
    <div className="console" aria-busy="true" aria-label="Loading the console">
      <nav className="console__rounds">
        <Skeleton width={64} height={12} />
        {[0, 1, 2].map((row) => (
          <Skeleton key={row} width="100%" height={73} />
        ))}
      </nav>
      <main className="console__main">
        <Skeleton width={420} height={36} />
        <Skeleton width={560} height={16} />
        <Skeleton width="100%" height={117} />
        <Skeleton width="100%" height={240} />
      </main>
    </div>
  )
}
