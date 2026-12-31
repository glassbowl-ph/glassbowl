import { type ComponentProps, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useParams } from 'react-router'

import { ApiError, apiUrl, drawBatch, getEvent, type RevealMode } from '../api'
import { PageMain } from '../components/PageMain'
import { isEventNotFound, messageOf } from '../lib/errorMessages'
import { useDue } from '../lib/time'
import { useLoaded } from '../lib/useLoaded'
import { useMediaQuery } from '../lib/useMediaQuery'
import { auditPath } from '../paths'
import { type PublicIndex, publicEvent } from '../public/publicApi'
import { usePublicState } from '../public/usePublicState'
import { usePageTitle } from '../seo/title'
import { setupPath } from '../setup/steps'

import { projectorClass, savedProjectorTheme } from './channel'
import { ConfirmCard, ControlBar, Hint } from './Controls'
import { useControlBar, useFullscreen } from './useControls'
import { actionLabel, confirmOf, type NextAction, nextAction, sameAction } from './nextAction'
import { type BatchBowl, type BatchBowlInput, useBatchBowl } from '../components/bowl/useBatchBowl'
import { type RoundsSeen, stageCountOf, stagePoolOf } from './bowlCount'
import {
  BetweenScreen,
  CountdownScreen,
  DoneScreen,
  Message,
  Stage,
  type StageProof,
  UnavailableScreen,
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
 * on the event. An event they can't open shows as unavailable (2.8), on the stage. Keyed by event,
 * so nothing (its title included) carries over from another. */
export function PresenterPage() {
  const { eventId = '' } = useParams()
  return <PresenterEvent key={eventId} eventId={eventId} />
}

function PresenterEvent({ eventId }: { eventId: string }) {
  const load = useCallback(() => getEvent(eventId), [eventId])
  const { failed, error } = useLoaded(load)
  // Only a refusal replaces the projector; a dropped connection shows as Reconnecting on it.
  if (failed && isRefusal(error)) return <PresenterUnavailable />
  return <Presenter eventId={eventId} />
}

/** Whether the event won't open for this account: not found (or an ID that isn't one), or forbidden. */
const isRefusal = (error: unknown) => isEventNotFound(error) || (error instanceof ApiError && error.status === 403)

/** Where the 16:9 stage, scaled to fit, would leave the words too small to read: a phone held
 * upright, say. */
const NARROW = '(orientation: portrait), (width < 600px)'

/** An event that won't open, said on the projector's own dark stage with the bowl still: no event
 * name, no Live badge and no QR code, since there's no record to open. On a narrow or upright
 * screen, an unscaled column instead, as nobody projects from there. */
function PresenterUnavailable() {
  usePageTitle('Not available')
  const narrow = useMediaQuery(NARROW)
  if (narrow) {
    return (
      <PageMain className={`present-column ${projectorClass('dark')}`}>
        <UnavailableScreen />
      </PageMain>
    )
  }
  return (
    <Stage name={null} online checkUrl={null} theme="dark" live={false} bowl={{ entries: UNKNOWN_POOL, phase: 'idle' }}>
      <UnavailableScreen />
    </Stage>
  )
}

/** It shows only results that are already public, polled from the public views; the countdown to
 * the random number is the drumroll, and the reveal animation is cosmetic. The operator steps
 * through the winners with Next (keys, a clicker, a click, the bar, or the console) and draws
 * the next batch from the bar's confirm card or from the console. */
function Presenter({ eventId }: { eventId: string }) {
  const live = usePublicState(eventId)
  const rounds = useMemo(() => live.index?.rounds.map((r) => r.round) ?? [], [live.index])
  const operator = useOperatorView(eventId, live.index?.version ?? null, rounds)
  // The name the stage shows, once the operator's view has it.
  usePageTitle('Projector', operator.name)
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
  // Whether the window opened on an event with nothing drawn yet, from the first index it shows:
  // reopened mid-event, the operator has already seen the keyboard hint.
  const [fresh, setFresh] = useState<boolean | undefined>(undefined)
  if (fresh === undefined && fed) setFresh(fed.batches.length === 0)

  // Finish the draw puts up the thank-you screen until something new goes on screen.
  const [finishedOn, setFinishedOn] = useState<BatchKey | null | undefined>(undefined)
  const modeOf = useCallback(
    (round: number): RevealMode => overrides[round] ?? operator.modes[round] ?? 'batch',
    [overrides, operator.modes],
  )
  const finishing = finishedOn !== undefined && finishedOn === show.current
  const shown = useMemo(
    () => viewOf({ index: fed, results: live.results, show, modeOf, labels: operator.labels, finished: finishing }),
    [fed, live.results, show, modeOf, operator.labels, finishing],
  )
  const counting = shown.view.kind === 'countdown'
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
  const hint = useHint(bar.visible, fresh)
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
        skew={live.skew}
      />
      <Hint visible={hint} theme={theme} foot={shown.view.kind === 'winners'} />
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
  /** The server's clock minus this one's, in milliseconds. */
  skew: number
}) {
  const { missing, unlocked, view, stage, seen, skew } = props
  // A wrong link, or a list not locked in yet: the bowl stands still, with no count.
  const shown = missing || unlocked ? null : view
  const pool = (shown && stagePoolOf(shown, seen)) ?? (seen.entries || UNKNOWN_POOL)
  const reveal = useBatchBowl({
    ...stageBatchOf(shown, pool),
    due: useDue(view.kind === 'countdown' ? view.revealAt : null, skew),
    // The projector replays each batch it shows: the room sees every winner lifted.
    replay: true,
  })
  const count = shown && stageCountOf(shown, seen, reveal.landed)
  const { body, extra } = screenOf(props, reveal)
  return (
    <Stage {...stage} bowl={reveal.bowl} count={count} {...extra}>
      {body}
    </Stage>
  )
}

/** What goes in the stage's middle, and what else the stage shows for it. */
function screenOf(
  { missing, unlocked, view, stage, skew }: ComponentProps<typeof Screen>,
  reveal: BatchBowl,
): { body: ReactNode; extra?: Partial<ComponentProps<typeof Stage>> } {
  if (missing) {
    return {
      body: <Message>This presenter link doesn’t match an event. Open it from the event’s console.</Message>,
      // No event at this link, so no public record for the QR code to open.
      extra: { checkUrl: null },
    }
  }
  if (unlocked) return { body: <UnlockedScreen lockUrl={unlocked} /> }
  switch (view.kind) {
    case 'loading':
      return { body: <Message>{stage.online ? 'Loading the draw…' : 'Glassbowl can’t be reached yet. Trying again…'}</Message> }
    case 'between':
      return { body: <BetweenScreen eyebrow={view.eyebrow} headline={view.headline} next={view.next} /> }
    case 'done':
      return { body: <DoneScreen winners={view.winners} rounds={view.rounds} /> }
    case 'countdown':
      return {
        body: <CountdownScreen {...view} skew={skew} />,
        extra: { drand: view.drand, proof: lockedProof(view.commitment) },
      }
    case 'winners': {
      const later = view.winners.every((_, i) => reveal.hasLanded(view.from + i)) ? view.later : 0
      return {
        body: <WinnersScreen {...view} landed={reveal.hasLanded} ballRef={reveal.refFor} />,
        extra: { drand: view.drand, proof: lockedProof(view.commitment), later },
      }
    }
    case 'void':
      return { body: <VoidScreen {...view} />, extra: { proof: { kind: 'aside' } } }
  }
}

const lockedProof = (commitment: string): StageProof => ({ kind: 'locked', commitment })

const NO_WINNERS: readonly string[] = []

/** The batch the bowl is for, holding ``pool``: the batch on screen, or the next one between draws;
 * ``null``: nothing to draw from yet (a wrong link, a list not locked in), so it stands still. */
function stageBatchOf(view: View | null, pool: number): Omit<BatchBowlInput, 'due' | 'replay'> {
  const still = { status: null, pool, winners: NO_WINNERS }
  switch (view?.kind) {
    case undefined:
      return { ...still, drawKey: 'still' }
    case 'loading':
      return { ...still, drawKey: 'loading' }
    case 'between':
      return { ...still, drawKey: view.next ? `next/${view.next.round}/${view.next.batch}` : 'between' }
    case 'done':
      return { ...still, drawKey: 'done' }
    case 'countdown':
      return { ...still, drawKey: view.drawKey, status: 'COMMITTED' }
    case 'winners':
      return { drawKey: view.drawKey, status: 'REVEALED', pool, winners: view.lifted }
    case 'void':
      return { ...still, drawKey: view.drawKey, status: 'VOIDED' }
  }
}

/** Whether to show the keyboard hint: for a while after the window opens on an event with nothing
 * drawn yet (``fresh``; never while that isn't known), until it goes full screen or the control
 * bar first shows. */
function useHint(barShown: boolean, fresh: boolean | undefined): boolean {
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
  return hint && fresh === true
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
