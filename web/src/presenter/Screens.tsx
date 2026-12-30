import type { ReactNode, RefCallback } from 'react'
import { Link } from 'react-router'

import { Bowl } from '../components/bowl/Bowl'
import type { BatchBowlProps } from '../components/bowl/useBatchBowl'
import { BowlCount } from '../components/draw/BowlCount'
import { Countdown } from '../components/draw/Countdown'
import {
  bowlCaptionParts,
  type BowlCountData,
  drandRound,
  fingerprintLabel,
  lockedBeforeLine,
  nextBatchLine,
  waitingLine,
} from '../components/draw/words'
import { Symbol } from '../components/Logo'
import type { WinnerLayout } from '../components/presenter/layout'
import { ProjectorWinnerGrid } from '../components/presenter/Projector'
import { displayUrl } from '../components/public/recordLink'
import type { Winner } from '../components/ui/winner'
import { useSecondsLeft } from '../lib/time'
import { eventsPath } from '../paths'
import type { Theme } from '../theme/theme'
import { projectorClass } from './channel'
import { QrCode } from './QrCode'
import { plural, type NextBatch } from './view'
import { PageMain } from '../components/PageMain'

/** The presenter window's screens, on a 1920 × 1080 stage scaled to the window (``.projector``),
 * dark by default or light for a bright room, as the operator picks in the console. The stage is
 * the presenter prototype's (bowl.html): the bowl in the middle, its count and the promise at the
 * bottom left, the honesty caption under it, and the QR code for the public record at the bottom
 * right, on every screen. */

/** The facts at the bottom left, under the count. ``locked``: the batch on screen was locked in
 * before its random number existed; ``aside``: it was set aside. */
export type StageProof = { kind: 'locked'; fingerprint: string } | { kind: 'aside' }

export function Stage(props: {
  name: string | null
  online: boolean
  /** The public record's address, for the QR code; ``null`` when the link matches no event. */
  checkUrl: string | null
  /** The organiser's logo, a full URL, in place of the Glassbowl mark (paid plans). */
  logo?: string | null
  /** "Powered by Glassbowl" beside Live (the Free plan). */
  badge?: boolean
  /** The projector's colours, apart from the operator's own theme. */
  theme: Theme
  /** Whether the draw is on: not before the list is locked in, nor once every round is done.
   * Off, the Live badge goes (Reconnecting… still shows). */
  live?: boolean
  /** What the bowl does on the screen: its pool, its phase and the winners it lifts. */
  bowl: BatchBowlProps
  /** Who's in the bowl, when it's known. */
  count?: BowlCountData | null
  /** The drand round the batch on screen is locked in to: the caption names it from lock-in on. */
  drand?: number | null
  proof?: StageProof
  /** "2 more →": winners still to come on the next screen, once this screen's have landed. */
  later?: number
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
        <Bowl size="stage" className="present__bowl" scheme={props.theme} {...props.bowl} />
        <PageMain className="present__main">{props.children}</PageMain>
        {props.later ? (
          <p className="present__cue">
            <span className="present__cue-big">{props.later} more →</span>
            <span className="present__cue-sub">on the next screen</span>
          </p>
        ) : null}
        <div className="present__facts">
          {props.count && <BowlCount count={props.count} />}
          {props.proof?.kind === 'locked' && (
            <>
              <p className="present__proof">{lockedBeforeLine}</p>
              <p className="present__fingerprint" title="The batch’s commitment: compare it with the public record">
                {fingerprintLabel(props.proof.fingerprint)}
              </p>
            </>
          )}
          {props.proof?.kind === 'aside' && <p className="present__proof">{setAsideLine}</p>}
        </div>
        <Caption drand={props.drand ?? null} />
        {props.checkUrl && <RecordQr checkUrl={props.checkUrl} />}
      </div>
    </div>
  )
}

/** The facts under a set-aside batch: true whether or not its winners were shown before the void. */
export const setAsideLine = 'Set aside, not deleted: it stays on the public record with its reason.'

/** The QR card, on screen in every state: scan it to open the draw's public record. */
function RecordQr({ checkUrl }: { checkUrl: string }) {
  return (
    <div className="present__qr">
      <div className="present__qr-code">
        <QrCode value={checkUrl} label="QR code for this draw’s public record" />
      </div>
      <p className="present__qr-title">Scan to check this draw</p>
      {/* The whole address, on two lines: an event's UUID is never cut off. */}
      <p className="present__qr-url">{displayUrl(checkUrl)}</p>
    </div>
  )
}

/** The permanent caption under the bowl: the bowl is an illustration; the winners come from the
 * public random number, named only once the batch is locked in. */
function Caption({ drand }: { drand: number | null }) {
  const [before, source, after] = bowlCaptionParts(drand)
  return (
    <p className="present__caption">
      {before}
      {drand === null ? source : <b>{source}</b>}
      {after}
    </p>
  )
}

/** Before a round starts, or between batches: what's next, not locked in yet. */
export function BetweenScreen({ eyebrow, headline, next }: { eyebrow: string; headline: string; next: NextBatch | null }) {
  return (
    <div className="present-headline-block present-enter">
      {eyebrow && <p className="present-eyebrow">{eyebrow}</p>}
      <h1 className="present-headline">{headline}</h1>
      {next && <p className="present-sub">{nextBatchLine(next)}</p>}
    </div>
  )
}

/** The thank-you screen, once every round has its winners (or the operator finishes): the moment
 * people want to check, and the QR code is on the stage. */
export function DoneScreen({ winners, rounds }: { winners: number; rounds: number }) {
  return (
    <div className="present-headline-block present-enter">
      <h1 className="present-headline">That’s the draw.</h1>
      <p className="present-sub">
        {plural(winners, 'winner')} in {plural(rounds, 'round')}. Thank you for coming.
      </p>
    </div>
  )
}

/** Before the entry list is locked in: nothing can be drawn yet, so the projector says so and
 * points the operator back to setup's last step. */
export function UnlockedScreen({ lockUrl }: { lockUrl: string }) {
  return (
    <div className="present-headline-block present-enter">
      <p className="present-eyebrow">Not ready to draw</p>
      <h1 className="present-headline">The list isn’t locked in yet.</h1>
      <p className="present-sub">
        Lock it in at the last step of setup, then the draw can start here.{' '}
        <a href={lockUrl} target="_blank" rel="noreferrer" className="present-unlocked__link">
          Go to Lock in
        </a>
      </p>
    </div>
  )
}

/** An event this account can't open, not found or forbidden alike (2.8 on the projector): said on
 * the dark stage, in the room's layout, never as the app's page or the API's words. As a catalogue
 * sample (/design) the headline is an ``h2``, so the catalogue keeps one ``h1``. */
export function UnavailableScreen({ sample = false }: { sample?: boolean }) {
  const Headline = sample ? 'h2' : 'h1'
  return (
    <div className="present-headline-block present-enter">
      {/* Not "Error 404": it says the same for an event this account may not open (a 403). */}
      <p className="present-eyebrow">Presenter</p>
      <Headline className="present-headline">This event isn’t available.</Headline>
      <p className="present-sub">
        Open the presenter from the event’s console, signed in as its owner or an operator.{' '}
        <Link to={eventsPath} className="present-unlocked__link">
          Go to your events
        </Link>
      </p>
    </div>
  )
}

/** Locked in, counting down to the public random number at ``revealAt`` (by the server's clock,
 * ``skew`` ms ahead of this one): the only screen that ticks. With live view off, once the number
 * is due the winners wait for the round to be complete. */
export function CountdownScreen(props: { eyebrow: string; drand: number; revealAt: number; skew: number; held: boolean; round: number }) {
  const left = useSecondsLeft(props.revealAt, props.skew)
  const heldNow = props.held && left <= 0
  return (
    <div className="present-headline-block">
      <p className="present-eyebrow">{props.eyebrow}</p>
      {heldNow ? (
        <>
          <p className="present-headline">Drawn.</p>
          <p className="present-sub">The winners go up when round {props.round} is complete.</p>
        </>
      ) : (
        <>
          <Countdown secondsLeft={left} size="stage" />
          <p className="present-sub">{waitingLine(props.drand)}</p>
        </>
      )}
    </div>
  )
}

/** One screen of a revealed batch, in committed order: one winner alone (one at a time), up to
 * three large in a row, or the 5 × 2 grid. Each tile shows once the bowl's lift has landed on its
 * ball: ``landed(i)`` says whether winner ``i`` of the batch has, and ``ballRef(i)`` is where it
 * lands. ``replay`` starts the screen afresh when it changes. */
export function WinnersScreen(props: {
  eyebrow: string
  drand: number | null
  redraw: string | null
  winners: Winner[]
  from: number
  layout: WinnerLayout
  replay: string
  landed: (index: number) => boolean
  ballRef: (index: number) => RefCallback<Element>
}) {
  const { winners, layout, from } = props
  return (
    <>
      <p className="present-batchhead">
        <span className="present-batchhead__round">{props.eyebrow}</span>
        {props.drand !== null && <span className="present-batchhead__drand">Public random number · {drandRound(props.drand)}</span>}
      </p>
      {props.redraw && <p className="present-batchhead__redraw">{props.redraw}</p>}
      <div className={`present-winners present-winners--${layout}`} key={props.replay}>
        <ProjectorWinnerGrid
          winners={winners}
          size={layout}
          landed={(i) => props.landed(from + i)}
          ballRef={(i) => props.ballRef(from + i)}
        />
      </div>
    </>
  )
}

/** The batch was voided: it's set aside, locked in again and drawn in a moment. */
export function VoidScreen({ eyebrow, batch, why }: { eyebrow: string; batch: number; why: string | null }) {
  return (
    <div className="present-headline-block">
      <p className="present-eyebrow">{eyebrow}</p>
      <h1 className="present-headline">Batch {batch} set aside</h1>
      <p className="present-sub">
        {why && `${why} `}
        We’ll lock in batch {batch} again and draw in a moment.
      </p>
    </div>
  )
}

export function Message({ children }: { children: ReactNode }) {
  return (
    <div className="present-headline-block">
      <p className="present-sub">{children}</p>
    </div>
  )
}
