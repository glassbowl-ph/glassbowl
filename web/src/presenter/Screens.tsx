import type { ReactNode } from 'react'

import { LockIcon, VoidIcon } from '../components/icons'
import { Symbol } from '../components/Logo'
import { ProjectorWinner, ProjectorWinnerGrid, type ProofKind, ProofStrip } from '../components/presenter/Projector'
import { ProjectorPool } from '../components/presenter/ProjectorPool'
import type { Winner } from '../components/ui/cards'
import { clock } from '../lib/time'
import type { Theme } from '../theme/theme'
import { projectorClass } from './channel'
import { QrCode } from './QrCode'
import { plural, type WinnerLayout } from './view'

/** The presenter window's screens, 5.1–5.7 on the "5 · Presenter window" boards: a 1920 × 1080
 * stage scaled to the window (``.projector``), dark by default or light for a bright room, as
 * the operator picks in the console. */

/** Where the pool starts on each screen, in the stage's pixels: clear of what's above it. */
type PoolAt = 'between' | 'countdown' | 'winners' | 'void'

export function Stage(props: {
  name: string | null
  online: boolean
  pool: PoolAt
  /** Between draws, the gold balls rest in the pool. */
  resting?: boolean
  /** The last seconds of a countdown: the pool trembles. */
  jiggle?: boolean
  strip?: { kind: ProofKind; fingerprint?: string }
  checkUrl: string
  /** The organiser's logo, a full URL, in place of the Glassbowl mark (paid plans). */
  logo?: string | null
  /** "Powered by Glassbowl" beside Live (the Free plan). */
  badge?: boolean
  /** The projector's colours, apart from the operator's own theme. */
  theme: Theme
  /** Whether the draw is on: not before the list is locked in, nor once every round is done.
   * Off, the Live badge goes (Reconnecting… still shows). */
  live?: boolean
  children: ReactNode
}) {
  const badge = props.online ? props.live !== false : true
  return (
    <div className={`present ${projectorClass(props.theme)}`}>
      <div className="present__stage">
        <header className="present__head">
          <span className="present__event">
            {props.logo ? (
              <img className="present__logo" src={props.logo} alt={props.name ? `${props.name} logo` : 'Organiser’s logo'} />
            ) : (
              <Symbol size={56} simple />
            )}
            {props.name && <span className="present__name">{props.name}</span>}
          </span>
          <span className="present__side">
            {props.badge && (
              <span className="present__badge">
                <Symbol size={40} simple />
                Powered by Glassbowl
              </span>
            )}
            {badge && (
              <span className={props.online ? 'present__live' : 'present__live present__live--lost'} role="status">
                <span className="present__dot" />
                {props.online ? 'Live' : 'Reconnecting…'}
              </span>
            )}
          </span>
        </header>
        <main className="present__main">{props.children}</main>
        <ProjectorPool
          className={`present-pool present-pool--${props.pool}${props.jiggle ? ' present-pool--jiggle' : ''}`}
          resting={props.resting}
        />
        {props.strip && <ProofStrip checkUrl={props.checkUrl} {...props.strip} />}
      </div>
    </div>
  )
}

/** 5.1: before a round starts, or once every winner is drawn. */
export function BetweenScreen({ eyebrow, headline, checkUrl }: { eyebrow: string; headline: string; checkUrl: string }) {
  return (
    <div className="present-between">
      <div>
        {eyebrow && <p className="present-between__round">{eyebrow}</p>}
        <h1 className="present-headline">{headline}</h1>
        <p className="present-between__scan">Scan to check any draw on your phone</p>
        <p className="present-between__url">{checkUrl.replace(/^https?:\/\//, '')}</p>
      </div>
      <div className="present-qr">
        <QrCode value={checkUrl} label="QR code for the audit page" />
      </div>
    </div>
  )
}

/** The thank-you screen, once every round has its winners (or the operator finishes): the moment
 * people want to check, so the QR code is back, with the address once. */
export function DoneScreen({ winners, rounds, checkUrl }: { winners: number; rounds: number; checkUrl: string }) {
  return (
    <div className="present-between present-done">
      <div>
        <h1 className="present-headline">That’s the draw.</h1>
        <p className="present-done__line">
          {plural(winners, 'winner')} in {plural(rounds, 'round')}. Thank you for coming.
        </p>
        <p className="present-between__scan">Scan to check every draw on your phone</p>
        <p className="present-between__url">{checkUrl.replace(/^https?:\/\//, '')}</p>
      </div>
      <div className="present-qr">
        <QrCode value={checkUrl} label="QR code for the audit page" />
      </div>
    </div>
  )
}

/** Before the entry list is locked in: nothing can be drawn yet, so the projector says so and
 * points the operator back to setup's last step. */
export function UnlockedScreen({ lockUrl }: { lockUrl: string }) {
  return (
    <div className="present-unlocked">
      <p className="present-eyebrow">Not ready to draw</p>
      <h1 className="present-headline">The entry list isn’t locked in yet.</h1>
      <p className="present-sub">
        Lock it in at the last step of setup, then the draw can start here.{' '}
        <a href={lockUrl} target="_blank" rel="noreferrer" className="present-unlocked__link">
          Go to Lock in
        </a>
      </p>
    </div>
  )
}

/** 5.2: locked in, counting down to the random number. ``left`` is in seconds; ``lockedAt`` is
 * when this window locked the batch in, if it did (otherwise the beacon round says which). */
export function CountdownScreen(props: {
  eyebrow: string
  beaconRound: string
  left: number
  held: boolean
  round: number
  lockedAt?: number
}) {
  const due = props.left <= 0
  return (
    <>
      <p className="present-eyebrow">{props.eyebrow}</p>
      <p className="present-locked">
        <LockIcon />
        {props.lockedAt
          ? `Locked in at ${new Date(props.lockedAt).toLocaleTimeString('en-GB', { hour12: false })}`
          : `Locked in · random number ${props.beaconRound}`}
      </p>
      {!due && (
        <p className="present-countdown" aria-live="off">
          Drawing in <span className="present-countdown__clock">{clock(props.left)}</span>
        </p>
      )}
      {due && !props.held && (
        <>
          <p className="present-countdown">Drawing now…</p>
          <p className="present-sub">Checking the random number.</p>
        </>
      )}
      {due && props.held && (
        <>
          <p className="present-countdown">Drawn.</p>
          <p className="present-sub">The winners go up when round {props.round} is complete.</p>
        </>
      )}
    </>
  )
}

/** 5.3–5.5: one screen of a revealed batch, in committed order: one winner alone (one at a
 * time), up to three large in a row, or the 5 × 2 grid. ``replay`` restarts the reveal when it
 * changes. */
export function WinnersScreen(props: {
  eyebrow: string
  winners: Winner[]
  layout: WinnerLayout
  replay: string
  page: { at: number; of: number } | null
  proof: string
}) {
  const { winners, layout } = props
  return (
    <>
      <p className="present-eyebrow">{props.eyebrow}</p>
      <div className={`present-winners present-winners--${layout}`} key={props.replay}>
        {layout === 'one' && winners[0] ? (
          <div className="projector-tiles projector-tiles--one">
            <ProjectorWinner winner={winners[0]} size="one" />
          </div>
        ) : (
          <ProjectorWinnerGrid winners={winners} />
        )}
      </div>
      <div className="present-meta">
        {props.page && props.page.of > 1 ? (
          <p className="present-pager">
            {Array.from({ length: Math.min(props.page.of, 12) }, (_, i) => (
              <span key={i} className={i === props.page?.at ? 'present-pager__dot present-pager__dot--on' : 'present-pager__dot'} />
            ))}
            Screen {props.page.at + 1} of {props.page.of}
          </p>
        ) : (
          <span />
        )}
        <p className="present-proof">{props.proof}</p>
      </div>
    </>
  )
}

/** 5.6: the batch was voided; it's locked in again and redrawn. */
export function VoidScreen({ eyebrow, batch, why }: { eyebrow: string; batch: number; why: string | null }) {
  return (
    <>
      <p className="present-eyebrow">{eyebrow}</p>
      <p className="present-void">
        <VoidIcon />
        Batch {batch} is void
      </p>
      <h1 className="present-headline">Nothing was drawn.</h1>
      <p className="present-sub">
        {why && `${why} `}
        We’ll lock in batch {batch} again and draw in a moment.
      </p>
    </>
  )
}

export function Message({ children }: { children: ReactNode }) {
  return <p className="present-sub">{children}</p>
}
