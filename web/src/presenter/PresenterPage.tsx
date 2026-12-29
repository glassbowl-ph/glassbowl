import { type ComponentProps, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useParams } from 'react-router'

import { ApiError, apiUrl, drawBatch, getEvent, type RevealMode } from '../api'
import { EventLoadFailed } from '../components/PageStatus'
import { messageOf } from '../lib/errorMessages'
import { useNow } from '../lib/time'
import { useLoaded } from '../lib/useLoaded'
import { auditPath } from '../paths'
import { type PublicIndex, publicEvent } from '../public/publicApi'
import { usePublicState } from '../public/usePublicState'
import { setupPath } from '../setup/steps'

import { projectorClass, savedProjectorTheme } from './channel'
import { ConfirmCard, ControlBar, Hint } from './Controls'
import { useControlBar, useFullscreen } from './useControls'
import { actionLabel, confirmOf, type NextAction, nextAction, sameAction } from './nextAction'
import { useBowlReveal } from '../components/bowl/useBowlReveal'
import { bowlPhaseOf } from '../components/bowl/phase'
import { type RoundsSeen, stageCountOf } from './bowlCount'
import {
  BetweenScreen,
  CountdownScreen,
  DoneScreen,
  Message,
  Stage,
  type StageBowl,
  type StageProof,
  UnlockedScreen,
  VoidScreen,
  WinnersScreen,
} from './Screens'
import { type BatchKey, initialShow, pastOf, showReducer } from './show'
import { useConsoleLink } from './useConsoleLink'
import { useOperatorView } from './useOperatorView'
import { usePresenterControls } from './usePresenterControls'
import { type View, viewOf } from './view'
import './presenter.css'

/** How long the keyboard hint stays up, unless the window goes full screen or the bar shows. */
const HINT_MS = 8000
/** How long a new version waits for its labels before going on screen without them. */
const LABEL_WAIT_MS = 2000

/** The presenter window (issue #21): what the room sees on the projector, for someone signed in
 * on the event. An event they can't open shows as unavailable (2.8). */
export function PresenterPage() {
  const { eventId = '' } = useParams()
  const load = useCallback(() => getEvent(eventId), [eventId])
  const { failed, error } = useLoaded(load)
  // Only a refusal replaces the projector; a dropped connection shows as Reconnecting on it.
  if (failed && error instanceof ApiError && [403, 404].includes(error.status)) return <EventLoadFailed error={error} />
  return <Presenter key={eventId} eventId={eventId} />
}

/** It shows only results that are already public, polled from the public views; the countdown to
 * the random number is the drumroll, and the reveal animation is cosmetic. The operator steps
 * through the winners with Next (keys, a clicker, a click, the bar, or the console) and draws
 * the next batch from the bar's confirm card or from the console. */
function Presenter({ eventId }: { eventId: string }) {
  const live = usePublicState(eventId)
  const rounds = useMemo(() => live.index?.rounds.map((r) => r.round) ?? [], [live.index])
  const operator = useOperatorView(eventId, live.index?.version ?? null, rounds)
  const [overrides, setOverrides] = useState<Record<number, RevealMode>>({})
  const [theme, setTheme] = useState(() => savedProjectorTheme(eventId))

  // A new public version goes on screen once its labels are in (signed in), so winners don't
  // appear as bare IDs and then change; if they're slow, after LABEL_WAIT_MS without them.
  const [gaveUp, setGaveUp] = useState<number | null>(null)
  const pending = live.index?.version ?? null
  const ready =
    pending !== null && (operator.denied || (operator.version ?? -1) >= pending || gaveUp === pending)
  useEffect(() => {
    if (pending === null || ready) return
    const timer = setTimeout(() => setGaveUp(pending), LABEL_WAIT_MS)
    return () => clearTimeout(timer)
  }, [pending, ready])

  // Each index that's ready moves the show on; done while rendering, so the screen never lags.
  const [show, dispatch] = useReducer(showReducer, initialShow)
  const [fed, setFed] = useState<PublicIndex | null>(null)
  if (ready && live.index !== fed) {
    setFed(live.index)
    if (live.index) dispatch({ type: 'index', batches: live.index.batches })
  }

  // Finish the draw puts up the thank-you screen until something new goes on screen.
  const [finishedOn, setFinishedOn] = useState<BatchKey | null | undefined>(undefined)
  const modeOf = (round: number): RevealMode => overrides[round] ?? operator.modes[round] ?? 'batch'
  const shown = viewOf({
    index: fed,
    results: live.results,
    show,
    modeOf,
    labels: operator.labels,
    finished: finishedOn !== undefined && finishedOn === show.current,
  })
  const counting = shown.view.kind === 'countdown'
  const now = useNow(counting) + live.skew
  const { setFast, poke } = live
  useEffect(() => setFast(counting), [counting, setFast])

  // Next and Back name the batch they're for, so a quick double press can't skip one.
  const onScreen = show.current
  const pressing = useRef({ key: onScreen, screens: shown.screens })
  // A layout effect: set while committing, before any key or message can arrive for the screen.
  useLayoutEffect(() => {
    pressing.current = { key: onScreen, screens: shown.screens }
  }, [onScreen, shown.screens])
  // While the confirm card is open, the stage's keys and clicks wait.
  const [asking, setAsking] = useState<NextAction | null>(null)
  const confirming = useRef(false)
  useLayoutEffect(() => {
    confirming.current = asking !== null
  }, [asking])
  const finished = shown.view.kind === 'done' && finishedOn !== undefined
  const next = useCallback(() => {
    if (!confirming.current) dispatch({ type: 'next', ...pressing.current })
  }, [])
  const previous = useCallback(() => {
    if (confirming.current) return
    if (finished) setFinishedOn(undefined)
    else dispatch({ type: 'previous', ...pressing.current })
  }, [finished])

  const past = useMemo(() => pastOf(show), [show])
  useConsoleLink(
    eventId,
    { online: live.online, showing: shown.showing, more: shown.more, past },
    { onModes: setOverrides, onTheme: setTheme, onNext: next, onNudge: poke },
  )
  const onClick = usePresenterControls(next, previous)

  // Drawing from the projector: the bar offers the next step once everything drawn is shown, and
  // nothing before the list is locked in (the server would refuse).
  const unlocked = operator.locked === false
  const action = shown.last && !unlocked ? nextAction(operator.rounds) : null
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  // The confirm card takes the bar's place at the foot of the stage, clear of the winners; as it
  // closes the bar comes back, so focus can return to it.
  const bar = useControlBar(counting || asking !== null)
  const { poke: showBar } = bar
  const close = useCallback(() => {
    setAsking(null)
    setFailure(null)
    showBar()
  }, [showBar])
  // The card asks about one step. If it no longer applies (the console drew meanwhile, so a
  // countdown is on, or the next step changed), it closes rather than offer a stale batch.
  if (asking !== null && !busy && (counting || !sameAction(asking, action))) {
    setAsking(null)
    setFailure(null)
  }
  const go = async (chosen: NextAction) => {
    if (chosen.kind === 'finish') {
      setFinishedOn(show.current)
      close()
      return
    }
    setBusy(true)
    setFailure(null)
    try {
      // Names the batch it means, so a batch drawn meanwhile from another screen isn't drawn twice.
      await drawBatch(eventId, chosen.round.number, chosen.batch)
      close()
      poke()
    } catch (error) {
      // Another screen drew that batch first: it stands, so close and show it, not an error.
      if (error instanceof ApiError && error.code === 'batch_already_drawn') {
        close()
        poke()
      } else {
        setFailure(messageOf(error))
      }
    } finally {
      setBusy(false)
      operator.refresh()
    }
  }

  const { full, toggle } = useFullscreen()
  const hint = useHint(bar.visible)
  const checkUrl = `${window.location.origin}${auditPath(eventId)}`
  const brand = useBrand(eventId)
  const isLive = !unlocked && shown.view.kind !== 'done'
  const stage = { name: operator.name, online: live.online, checkUrl, theme, live: isLive, ...brand }
  const seen: RoundsSeen = { rounds: operator.rounds, entries: operator.entries, denied: operator.denied }
  const step = shown.view.kind === 'winners' ? Math.min(show.step, shown.screens - 1) : 0

  return (
    // The keyboard does the same (usePresenterControls).
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div className={bar.visible ? 'present-root' : 'present-root present-root--idle'} onClick={onClick}>
      <Screen
        missing={live.missing}
        unlocked={unlocked ? `${window.location.origin}${setupPath(eventId, 'lock')}` : null}
        view={shown.view}
        stage={stage}
        seen={seen}
        now={now}
      />
      <Hint visible={hint} theme={theme} />
      <div className={projectorClass(theme)}>
        {asking && (
          <ConfirmCard
            eventId={eventId}
            confirm={confirmOf(asking, asking.kind === 'finish' ? 'batch' : modeOf(asking.round.number), operator.entries)}
            draws={asking.kind !== 'finish'}
            busy={busy}
            failure={failure}
            onGo={() => void go(asking)}
            onClose={close}
          />
        )}
        <ControlBar
          visible={bar.visible}
          position={shown.position}
          onBack={step > 0 || finished ? previous : null}
          onNext={shown.view.kind === 'winners' && !shown.last ? next : null}
          action={action && !asking ? { label: actionLabel(action), onClick: () => setAsking(action) } : null}
          full={full}
          onFullscreen={toggle}
          onFocus={bar.onFocus}
          onBlur={bar.onBlur}
        />
      </div>
    </div>
  )
}

/** What every screen's stage shows: the event, the connection, the audit link and the brand. */
type StageProps = Pick<ComponentProps<typeof Stage>, 'name' | 'online' | 'checkUrl' | 'theme' | 'live' | 'logo' | 'badge'>

/** How many balls the bowl holds when nobody has said how many entries there are. */
const UNKNOWN_POOL = 120

/** The screen for what the window has to show, on its stage, with its bowl: still between draws,
 * shaking while a batch waits for its random number, then lifting its winners into their tiles. */
function Screen(props: {
  missing: boolean
  /** Setup's Lock in step, while the entry list isn't locked in; otherwise ``null``. */
  unlocked: string | null
  view: View
  stage: StageProps
  seen: RoundsSeen
  now: number
}) {
  const { missing, view, stage, seen, now } = props
  // A wrong link, or a list not locked in yet: the bowl stands still, with no count.
  const { bowl, count, reveal } = useStageBowl(missing || props.unlocked ? STILL : view, seen, now)
  const on = { ...stage, bowl, count }

  if (missing) {
    return (
      // No event at this link, so no public record for the QR code to open.
      <Stage {...on} checkUrl={null}>
        <Message>This presenter link doesn’t match an event. Open it from the event’s console.</Message>
      </Stage>
    )
  }
  if (props.unlocked) {
    return (
      <Stage {...on}>
        <UnlockedScreen lockUrl={props.unlocked} />
      </Stage>
    )
  }
  switch (view.kind) {
    case 'loading':
      return (
        <Stage {...on}>
          <Message>{stage.online ? 'Loading the draw…' : 'Glassbowl can’t be reached yet. Trying again…'}</Message>
        </Stage>
      )
    case 'between':
      return (
        <Stage {...on}>
          <BetweenScreen eyebrow={view.eyebrow} headline={view.headline} next={view.next} />
        </Stage>
      )
    case 'done':
      return (
        <Stage {...on}>
          <DoneScreen winners={view.winners} rounds={view.rounds} />
        </Stage>
      )
    case 'countdown':
      return (
        <Stage {...on} drand={view.drand} proof={lockedProof(view.fingerprint)}>
          <CountdownScreen {...view} left={(view.revealAt - now) / 1000} />
        </Stage>
      )
    case 'winners': {
      const later = reveal.landed >= view.from + view.winners.length ? view.later : 0
      return (
        <Stage {...on} drand={view.drand} proof={lockedProof(view.fingerprint)} later={later}>
          <WinnersScreen {...view} landed={reveal.landed} ballRef={reveal.refFor} />
        </Stage>
      )
    }
    case 'void':
      return (
        <Stage {...on} proof={{ kind: 'aside' }}>
          <VoidScreen {...view} />
        </Stage>
      )
  }
}

const lockedProof = (fingerprint: string): StageProof => ({ kind: 'locked', fingerprint })

/** The bowl for what's on screen, the count under it, and its winners' landings. While a new
 * version loads, the bowl keeps what it had, so it doesn't refill for a moment. */
function useStageBowl(view: View, seen: RoundsSeen, now: number) {
  const key = drawKeyOf(view)
  const entries = stageCountOf(view, seen, 0)?.inBowl ?? (seen.entries || UNKNOWN_POOL)
  const [kept, setKept] = useState({ key: '', entries: UNKNOWN_POOL })
  const pool = key === null ? kept : { key, entries }
  if (pool.key !== kept.key || pool.entries !== kept.entries) setKept(pool)
  const reveal = useBowlReveal(pool.key)
  const bowl: StageBowl = {
    entries: pool.entries,
    phase: phaseOf(view, now),
    drawKey: pool.key,
    winners: view.kind === 'winners' ? view.lifted : NO_WINNERS,
    targetOf: reveal.targetOf,
    onLanded: reveal.onLanded,
  }
  return { bowl, count: stageCountOf(view, seen, reveal.landed), reveal }
}

const NO_WINNERS: readonly string[] = []
const STILL: View = { kind: 'between', eyebrow: '', headline: '', next: null }

/** Which pool the bowl holds: the batch on screen's, or the next one's between draws; ``null``
 * while loading. */
function drawKeyOf(view: View): string | null {
  switch (view.kind) {
    case 'loading':
      return null
    case 'between':
      return view.next ? `next/${view.next.round}/${view.next.batch}` : 'between'
    case 'done':
      return 'done'
    default:
      return view.drawKey
  }
}

function phaseOf(view: View, now: number) {
  if (view.kind === 'countdown') return bowlPhaseOf({ status: 'COMMITTED', revealAt: view.revealAt, now })
  if (view.kind === 'winners') return bowlPhaseOf({ status: 'REVEALED', revealAt: 0, now })
  return 'idle'
}

/** Whether to show the keyboard hint: for a while after the window opens, until it goes full
 * screen or the control bar first shows. */
function useHint(barShown: boolean): boolean {
  const [hint, setHint] = useState(true)
  if (barShown && hint) setHint(false)
  useEffect(() => {
    const timer = setTimeout(() => setHint(false), HINT_MS)
    const onChange = () => {
      if (document.fullscreenElement) setHint(false)
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('fullscreenchange', onChange)
    }
  }, [])
  return hint
}

/** The organiser's logo (paid plans) or the "Powered by Glassbowl" badge (Free), from the
 * event's public details. Neither until they load, so a paid event never flashes the badge. */
function useBrand(eventId: string): { logo: string | null; badge: boolean } {
  const [brand, setBrand] = useState<{ logo: string | null; badge: boolean }>({ logo: null, badge: false })
  useEffect(() => {
    let current = true
    publicEvent(eventId)
      .then((about) => current && setBrand({ logo: about.logo && apiUrl(about.logo), badge: about.badge }))
      .catch(() => undefined) // the mark stays; the draw doesn't depend on it
    return () => {
      current = false
    }
  }, [eventId])
  return brand
}
