import { type FocusEvent, type MouseEvent, type ReactNode, useEffect, useRef } from 'react'

import { canDraw, type CheckResults, usePreDrawCheck } from '../console/checks'
import { ArrowLeftIcon, CheckIcon, WarningIcon } from '../components/icons'
import type { Theme } from '../theme/theme'
import { projectorClass } from './channel'
import type { Confirm } from './nextAction'

/** The same-screen controls (the presenter prototype): a bar that appears while the mouse moves,
 * a confirm card before anything is drawn, and the keyboard hint for the first seconds. Only the
 * card's button draws: keys and clicks on the stage step through what's already drawn. */

/** Clicks inside a control never reach the stage, where a click is Next. */
const stop = (event: MouseEvent) => event.stopPropagation()

export function ControlBar(props: {
  visible: boolean
  position: string
  onBack: (() => void) | null
  /** Next, while the batch has more screens. */
  onNext: (() => void) | null
  /** What comes next once it's all shown: opens the confirm card. */
  action: { label: string; onClick: () => void } | null
  full: boolean
  onFullscreen: () => void
  onFocus: () => void
  onBlur: (event: FocusEvent) => void
}) {
  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div
      className={props.visible ? 'present-bar' : 'present-bar present-bar--off'}
      role="toolbar"
      aria-label="Presenter controls"
      inert={!props.visible}
      onClick={stop}
      onFocus={props.onFocus}
      onBlur={props.onBlur}
    >
      <button type="button" className="present-bar__button" disabled={!props.onBack} onClick={props.onBack ?? undefined}>
        <ArrowLeftIcon />
        Back
      </button>
      {props.position && <span className="present-bar__position">{props.position}</span>}
      {props.onNext && (
        <button type="button" className="present-bar__button present-bar__button--go" onClick={props.onNext}>
          Next
          <ArrowRight />
        </button>
      )}
      {!props.onNext && props.action && (
        <button type="button" className="present-bar__button present-bar__button--go" onClick={props.action.onClick}>
          {props.action.label}
          <ArrowRight />
        </button>
      )}
      <span className="present-bar__divider" aria-hidden="true" />
      <button type="button" className="present-bar__button" onClick={props.onFullscreen}>
        <FullscreenIcon />
        {props.full ? 'Exit full screen' : 'Full screen'}
      </button>
    </div>
  )
}

/** The card before anything is drawn: what will happen, the pre-draw check (for a draw), then
 * Draw now or Not yet. Esc closes it. */
export function ConfirmCard(props: {
  eventId: string
  confirm: Confirm
  /** Whether pressing the button draws (and so needs the pre-draw check) or only finishes. */
  draws: boolean
  busy: boolean
  failure: string | null
  onGo: () => void
  onClose: () => void
}) {
  const { onClose } = props
  // Focus moves into the card when it opens (the button that opened it is gone), and back to
  // the bar when it closes.
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => {
    card.current?.focus()
    return () => document.querySelector<HTMLElement>('.present-bar button:not(:disabled)')?.focus()
  }, [])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div
      ref={card}
      className="present-confirm"
      role="dialog"
      aria-modal="true"
      aria-label={props.confirm.title}
      tabIndex={-1}
      onClick={stop}
    >
      <p className="present-confirm__title">{props.confirm.title}</p>
      {props.confirm.lines.map((line) => (
        <p key={line} className="present-confirm__line">
          <CheckIcon />
          {line}
        </p>
      ))}
      {props.draws ? (
        <Checked eventId={props.eventId}>
          {(ready) => <Actions {...props} ready={ready} />}
        </Checked>
      ) : (
        <Actions {...props} ready />
      )}
    </div>
  )
}

/** Runs the console's pre-draw check while the card is open, and says what blocks drawing. */
function Checked({ eventId, children }: { eventId: string; children: (ready: boolean) => ReactNode }) {
  const { results, running, run } = usePreDrawCheck(eventId)
  const blocker = running ? null : firstProblem(results)
  return (
    <>
      {running && <p className="present-confirm__note">Checking the connection and the random number…</p>}
      {blocker && (
        <div className="present-confirm__warning" role="alert">
          <WarningIcon />
          <span>
            <strong>{blocker.title}</strong> {blocker.detail}
          </span>
          <button type="button" className="present-bar__button" onClick={run}>
            Check again
          </button>
        </div>
      )}
      {children(!running && canDraw(results))}
    </>
  )
}

/** The checks that must pass to draw (the presenter window's own check is this window). */
function firstProblem(results: CheckResults) {
  if (results.device.outcome === 'warning') return results.device
  if (results.beacon.outcome === 'warning') return results.beacon
  return null
}

function Warning({ text }: { text: string | null }) {
  return text ? (
    <p className="present-confirm__warning" role="alert">
      <WarningIcon />
      {text}
    </p>
  ) : null
}

function Actions(props: { confirm: Confirm; busy: boolean; failure: string | null; ready: boolean; onGo: () => void; onClose: () => void }) {
  return (
    <>
      <Warning text={props.confirm.blocked} />
      <Warning text={props.failure} />
      <div className="present-confirm__actions">
        <button
          type="button"
          className="present-bar__button present-bar__button--go"
          disabled={!props.ready || props.busy || props.confirm.blocked !== null}
          aria-busy={props.busy || undefined}
          onClick={props.onGo}
        >
          {props.confirm.button}
        </button>
        <button type="button" className="present-bar__button" onClick={props.onClose}>
          Not yet
        </button>
      </div>
    </>
  )
}

/** The keyboard hint for the first seconds: on the right above the QR card, clear of the bowl; with
 * winners on screen (the grid's second row reaches that spot), in the control bar's place along the
 * stage's foot, as the bar and the hint never show together. */
export function Hint({ visible, theme, foot }: { visible: boolean; theme: Theme; foot: boolean }) {
  return (
    <p
      className={`present-hint ${projectorClass(theme)}${foot ? ' present-hint--foot' : ''}${visible ? '' : ' present-hint--off'}`}
      aria-hidden={!visible}
    >
      <span className="present-hint__group">
        <kbd>Space</kbd>
        <kbd>→</kbd>
        Next
      </span>
      <span className="present-hint__group">
        <kbd>←</kbd>
        Back
      </span>
      <span className="present-hint__group">
        <kbd>F</kbd>
        Full screen
      </span>
      <span className="present-hint__group present-hint__group--click">or click anywhere</span>
    </p>
  )
}

function ArrowRight() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 6l8 8-8 8" />
    </svg>
  )
}

function FullscreenIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 11V5h6M17 5h6v6M23 17v6h-6M11 23H5v-6" />
    </svg>
  )
}
