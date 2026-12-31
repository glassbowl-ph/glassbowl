import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Navigate, useParams } from 'react-router'

import {
  ApiError,
  auditHead,
  type Batch,
  drawBatch,
  type EventSummary,
  getEvent,
  getRoundState,
  listMembers,
  listRounds,
  type RoundState,
} from '../api'
import { PlusIcon } from '../components/icons'
import { EventLoadFailed, RemovedFromEvent } from '../components/EventLoadFailed'
import { Skeleton } from '../components/PageStatus'
import { isLateNumber, nextBatchOf } from '../components/draw/rules'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { TopbarActionsContext, useCrumb } from '../layouts/crumb'
import { messageOf } from '../lib/errorMessages'
import { useDue } from '../lib/time'
import { useLoaded } from '../lib/useLoaded'
import { useMediaQuery } from '../lib/useMediaQuery'
import { eventPath } from '../paths'
import { usePageTitle } from '../seo/title'
import { PlanBadge } from '../setup/PlanBadge'
import { planName } from '../setup/plan'
import { RoundEditor } from '../setup/RoundEditor'

import { checkAccessAfter } from './access'
import { DrawDialog, RedrawDialog, VoidDialog } from './dialogs'
import { STATUS_HEADING_ID } from './DrawCard'
import { currentRound, latestBatch } from './progress'
import { RoundList } from './RoundList'
import { PresenterControl } from './PresenterControl'
import { RoundPanel } from './RoundPanel'
import { type StreamRecord, useEventStream } from './useEventStream'
import { usePresenterLink } from './usePresenterLink'
import { useRoundStates } from './useRoundStates'
import './console.css'
import { PageMain } from '../components/PageMain'

/** Where the console goes narrow (console.css): the top bar's actions move into the page. */
const NARROW = '(max-width: 860px)'

/** After a batch's random number is due, how long to wait for the stream before asking. */
const LATE_RESULT_MS = 5000

/** ``owner`` is the owner's address, for the removed state: once removed, an operator can't ask
 * for it, so it's read up front (``null`` if that read failed). */
type Loaded = { event: EventSummary; rounds: RoundState[]; head: number; owner: string | null }

/** The dialog open over the console: lock in the next batch, redraw a winner (``entryId`` first in
 * it), void the newest batch, or add a round. */
type OpenDialog = { kind: 'draw' } | { kind: 'redraw'; entryId: string } | { kind: 'void' } | { kind: 'add' }

/** Screens 4.1–4.5: where the operator draws the event's batches, round by round. Keyed by event,
 * so another event's name never stands in its title or crumb while it loads, or if it fails to. */
export function ConsolePage() {
  const { eventId = '' } = useParams()
  return <ConsoleEvent key={eventId} eventId={eventId} />
}

function ConsoleEvent({ eventId }: { eventId: string }) {
  const load = useCallback(async (): Promise<Loaded> => {
    // The head first: the stream starts after it, so nothing committed while loading is missed.
    const head = await auditHead(eventId)
    const [event, rounds, members] = await Promise.all([
      getEvent(eventId),
      listRounds(eventId),
      listMembers(eventId).catch(() => []),
    ])
    const states = await Promise.all(rounds.map((round) => getRoundState(eventId, round.number)))
    const owner = members.find((member) => member.role === 'owner')?.email ?? null
    return { event, rounds: states, head: head.seq, owner }
  }, [eventId])
  const { value: loaded, failed, error } = useLoaded(load)
  const [gone, setGone] = useState(false)
  const onGone = useCallback(() => setGone(true), [])
  useCrumb(loaded?.event.name)

  // Each state titles the tab itself: a failure as EventLoadFailed says, the rest as the console.
  if (failed) return <EventLoadFailed error={error} />
  if (!loaded) return <ConsoleLoading />
  if (gone) return <ConsoleRemoved event={loaded.event.name} owner={loaded.owner} />
  if (loaded.event.frozen_at === null) return <Navigate to={eventPath(eventId)} replace />
  return <Console eventId={eventId} initial={loaded} onGone={onGone} />
}

/** The console once its account can't open the event any more, titled as such. */
function ConsoleRemoved({ event, owner }: { event: string; owner: string | null }) {
  usePageTitle('No longer on this event')
  return <RemovedFromEvent event={event} owner={owner} />
}

function Console({ eventId, initial, onGone }: { eventId: string; initial: Loaded; onGone: () => void }) {
  const { event, head } = initial
  usePageTitle('Console', event.name)
  const { rounds, applyRound, reloadRound, reloadAll } = useRoundStates(eventId, initial.rounds)
  // The round on screen: the one being drawn, until the operator moves on ("Finish round"), so
  // a round's last batch stays in view once it's drawn.
  const [selected, setSelected] = useState<number | null>(
    () => (currentRound(initial.rounds) ?? initial.rounds.at(-1))?.number ?? null,
  )
  const [lockedAt, setLockedAt] = useState<Record<string, number>>({})
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  const closeDialog = useCallback(() => setDialog(null), [])
  const onAdd = useCallback(() => setDialog({ kind: 'add' }), [])
  const onDraw = useCallback(() => setDialog({ kind: 'draw' }), [])
  const onRedraw = useCallback((entryId: string) => setDialog({ kind: 'redraw', entryId }), [])
  const onVoid = useCallback(() => setDialog({ kind: 'void' }), [])
  // The round whose settings are being changed; only a round with no batch yet (#90).
  const [editing, setEditing] = useState<RoundState | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [drawing, setDrawing] = useState(false)
  const presenterLink = usePresenterLink(eventId)
  const actionsSlot = useContext(TopbarActionsContext)
  const narrow = useMediaQuery(NARROW)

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
  const stream = useEventStream(eventId, head, onRecord, () => void reloadAll())
  const connected = stream !== 'reconnecting'
  useEffect(() => {
    if (stream === 'gone') onGone()
  }, [stream, onGone])

  const latest = shown ? latestBatch(shown) : undefined

  // If the result is late (a dropped stream), ask for it rather than wait for the reconnect.
  const late = useDue(latest?.status === 'COMMITTED' ? Date.parse(latest.reveal_at) + LATE_RESULT_MS : null)
  useLateResultPoll(late ? shown?.number : undefined, reloadRound)

  /** Locks in the round's next batch, naming it so a screen that drew it first wins (409
   * ``batch_already_drawn``: that batch stands, so it's shown, not an error). True when this
   * console locked it in. */
  const draw = async (round: RoundState): Promise<boolean> => {
    setDrawing(true)
    setFailure(null)
    try {
      const batch = await drawBatch(eventId, round.number, nextBatchOf(round))
      setLockedAt((all) => ({ ...all, [`${batch.round}/${batch.batch}`]: Date.now() }))
      await reloadRound(round.number)
      return true
    } catch (error) {
      if (error instanceof ApiError && error.code === 'batch_already_drawn') await reloadRound(round.number)
      else {
        setFailure(messageOf(error))
        checkAccessAfter(error, eventId, onGone)
      }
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
        !narrow &&
        createPortal(
          <>
            <PlanBadge event={event} withLimit />
            <PresenterControl eventId={eventId} presenter={presenterLink.presenter} />
          </>,
          actionsSlot,
        )}
      {narrow && (
        // On a narrow screen the top bar has no room for these, so they head the page; the plan
        // without its limit, so both fit on one line.
        <div className="console__bar">
          <PlanBadge event={event} />
          <PresenterControl eventId={eventId} presenter={presenterLink.presenter} />
        </div>
      )}
      <RoundList
        rounds={rounds}
        current={current}
        shown={shown}
        onSelect={setSelected}
        onEdit={setEditing}
        onAdd={onAdd}
        limitNote={atRoundLimit ? `${planName(event)} covers up to ${event.limits.rounds} rounds.` : null}
      />

      <PageMain className="console__main">
        {/* The round panel has the live region; without a round, only the connection has news. */}
        {!shown && (
          <p className="visually-hidden" role="status">
            {connected ? '' : 'Connection lost. Reconnecting.'}
          </p>
        )}
        {shown ? (
          <RoundPanel
            eventId={eventId}
            round={shown}
            current={current}
            entries={event.entry_count}
            mode={presenterLink.modes[shown.number] ?? shown.reveal_mode}
            onMode={(mode) => presenterLink.changeMode(shown.number, mode)}
            projectorTheme={presenterLink.projectorTheme}
            onProjectorTheme={presenterLink.changeProjectorTheme}
            lockedAt={latest ? lockedAt[`${latest.round}/${latest.batch}`] : undefined}
            presenter={presenterLink.presenter}
            onPresenterNext={presenterLink.next}
            drawing={drawing}
            failure={failure}
            onDraw={onDraw}
            onRedraw={onRedraw}
            onVoid={onVoid}
            onEdit={setEditing}
            onNext={setSelected}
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
      </PageMain>

      {dialog?.kind === 'draw' && shown && (
        <DrawDialog
          round={shown}
          mode={presenterLink.modes[shown.number] ?? shown.reveal_mode}
          entries={event.entry_count}
          onDraw={() => {
            setDialog(null)
            void draw(shown)
          }}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === 'redraw' && latest && (
        <RedrawDialog
          eventId={eventId}
          batch={latest}
          entryId={dialog.entryId}
          onDone={(state) => {
            applyRound(state)
            setDialog(null)
            // The row whose Redraw opened the dialog is replaced, so focus would fall to the page:
            // it goes to the status heading, as after a lock-in or a reveal.
            focusStatusSoon()
          }}
          onClose={closeDialog}
          onGone={onGone}
        />
      )}
      {dialog?.kind === 'void' && latest && (
        <VoidDialog
          eventId={eventId}
          batch={latest}
          voids={voids}
          onDone={(state) => {
            applyRound(state)
            setDialog(null)
          }}
          onClose={closeDialog}
          onGone={onGone}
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
      {dialog?.kind === 'add' && atRoundLimit && (
        <Dialog title="Add a round" icon={<PlusIcon size={24} />} onClose={closeDialog}>
          {/* The console only runs locked events, and a locked event's plan can't change (the
              server refuses), so there's nothing to buy here: it explains, for owner and operator. */}
          <p>
            {planName(event)} covers up to {event.limits.rounds} rounds, and an event’s plan can’t change once its list
            is locked in.
          </p>
          <div className="dialog__actions">
            <Button variant="ghost" onClick={closeDialog}>
              Close
            </Button>
          </div>
        </Dialog>
      )}
      {dialog?.kind === 'add' && !atRoundLimit && (
        <Dialog title="Add a round" icon={<PlusIcon size={24} />} onClose={closeDialog}>
          <RoundEditor
            eventId={eventId}
            number={nextNumber}
            onSaved={() => {
              setDialog(null)
              void reloadAll()
            }}
            onCancel={closeDialog}
          />
        </Dialog>
      )}
    </div>
  )
}

/** Once the dialog has closed (its focus hand-back has run), moves focus to the draw card's status heading. */
function focusStatusSoon() {
  requestAnimationFrame(() => document.getElementById(STATUS_HEADING_ID)?.focus())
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
  const late = latest?.status === 'VOIDED' && amendable && isLateNumber(latest.void_reason)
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
  usePageTitle('Console')
  return (
    <div className="console" aria-busy="true" aria-label="Loading the console">
      <nav className="console__rounds">
        <Skeleton width={64} height={12} />
        {[0, 1, 2].map((row) => (
          <Skeleton key={row} width="100%" height={73} />
        ))}
      </nav>
      <PageMain className="console__main">
        <Skeleton width={420} height={36} />
        <Skeleton width={560} height={16} />
        <Skeleton width="100%" height={117} />
        <Skeleton width="100%" height={240} />
      </PageMain>
    </div>
  )
}
