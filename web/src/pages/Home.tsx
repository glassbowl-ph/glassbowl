import { useEffect } from 'react'
import { Link, useLocation } from 'react-router'

import { BatchIcon, ProjectorIcon, QrIcon, RedrawIcon, TicketIcon, TickIcon, UploadIcon } from '../components/icons'
import { AccountDeletedNote } from '../components/public/AccountDeletedNote'
import { NumberBall } from '../components/public/NumberBall'
import { PlanTicketShort } from '../components/public/PlanTicket'
import { LARGER_EVENTS, PLANS } from '../components/public/plans'
import { PublicPage } from '../components/public/PublicPage'
import { Receipt, ReceiptChecks } from '../components/public/Receipt'
import { CHECK_A_DRAW } from '../components/public/sections'
import { useReceiptPrint } from '../components/public/useReceiptPrint'
import { Badge } from '../components/ui/Badge'
import { buttonClass } from '../components/ui/buttonClass'
import { Button } from '../components/ui/Button'
import { formatCount } from '../lib/counts'
import { FREE_ENTRIES } from '../setup/plan'
import { DEMO_LIST } from './demoEvent'
import { HomeDemo } from './HomeDemo'
import './Home.css'

const STEPS = [
  {
    title: 'Lock in your list',
    body: 'Upload your entries from a spreadsheet. Once you lock the list in, it can’t change, and its fingerprint is published.',
  },
  {
    title: 'A public random number',
    body: 'Each batch is locked in before its random number exists. Nobody controls that number, so nobody can choose the winners.',
  },
  {
    title: 'Anyone can check',
    body: 'Every draw goes on a public record. Anyone can scan the QR code and re-run the draw on their own phone. It’s free, on every plan.',
  },
]

const FEATURES = [
  {
    icon: <BatchIcon size={24} />,
    title: 'Rounds and batches',
    body: 'Set up a round per prize. Draw its winners a batch at a time, with earlier winners left out unless you say otherwise.',
  },
  {
    icon: <ProjectorIcon size={24} />,
    title: 'A projector view',
    body: 'A big screen for the room. Reveal a whole batch at once, or one winner at a time, while you press Next.',
  },
  {
    icon: <RedrawIcon size={24} />,
    title: 'Fair redraws',
    body: 'Someone not there? The next reserve in the locked-in order wins, so nobody picks the replacement. Every redraw is recorded with its reason.',
  },
  {
    icon: <QrIcon size={24} />,
    title: 'A public record',
    body: 'Each event gets a page anyone can open from a QR code: every round, batch and redraw, and any batch set aside, updated as you go.',
  },
  {
    icon: <UploadIcon size={24} />,
    title: 'Bring any list',
    body: 'CSV, Excel or plain text. We give each entry a public ID, so names never have to appear on screen.',
  },
  {
    icon: <TicketIcon size={24} />,
    title: 'Pay per event',
    body: `Free up to ${formatCount(FREE_ENTRIES)} entries. Bigger events buy one Event Pass, with no subscription to cancel later.`,
  },
]

/** The example check: the demo event's lines, as a phone shows them. */
const CHECKED = [
  `The entry list matches its fingerprint (${DEMO_LIST.fingerprint})`,
  '6 public random numbers from drand, all genuine and signed',
  '13 winners, in the same order',
]

/** The section ``#how-it-works`` names; a malformed escape (``#%``) names none. */
function sectionId(hash: string): string {
  try {
    return decodeURIComponent(hash.slice(1))
  } catch {
    return ''
  }
}

/** Scrolls to the section the address names (``/#how-it-works``), which the router leaves alone. */
function useHashScroll() {
  // On the location's key, not the hash: following the same #link again still scrolls.
  const { hash, key } = useLocation()
  useEffect(() => {
    if (hash) document.getElementById(sectionId(hash))?.scrollIntoView()
  }, [hash, key])
}

/** Screen 8.1: the public home page. Static, like pricing: it needs no account and no server, so
 * a visitor never wakes the API or the database. */
export function Home() {
  useHashScroll()
  return (
    <PublicPage>
      <AccountDeletedNote />
      <section className="public-inner home-hero" aria-labelledby="home-title">
        <div className="home-hero__pitch">
          <p className="page-eyebrow">Raffle draws for events</p>
          <h1 id="home-title" className="hero home-hero__title">
            Draw winners <em>everyone</em> can check.
          </h1>
          <p className="lead-large home-hero__lead">
            Run every round of your raffle from one screen. Winners are drawn in batches from a public random number,
            shown on the projector, and anyone in the room can check the draw on their phone.
          </p>
          <div className="home__actions">
            <Link to="/sign-in" className={buttonClass('primary', 'large')}>
              Start free
            </Link>
            <a href="#how-it-works" className={buttonClass('secondary', 'large')}>
              See how it works
            </a>
          </div>
          <p className="home-hero__note">Free up to {formatCount(FREE_ENTRIES)} entries. No card needed.</p>
        </div>
        <HomeDemo />
      </section>

      <section id="how-it-works" className="band" aria-labelledby="how-title">
        <div className="public-inner">
          <p className="page-eyebrow">How it works</p>
          <h2 id="how-title" className="display home__heading">
            Fair by design, not by promise.
          </h2>
          <p className="lead home__sub">The winners can’t be known or picked before they’re drawn, and every draw can be checked.</p>
          <div className="home-steps">
            <svg className="home-steps__path" viewBox="0 0 1136 110" preserveAspectRatio="none" aria-hidden="true">
              <path d="M36 36 C 208 -12, 308 118, 431 84 S 668 -12, 825 36" />
            </svg>
            <ol className="home-steps__list">
              {STEPS.map((step, i) => (
                <li key={step.title} className="home-step">
                  <NumberBall n={i + 1} size="xlarge" className="home-step__ball" />
                  <h3 className="heading-3 home-step__title">{step.title}</h3>
                  <p className="home-step__body">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section className="home-plain" aria-labelledby="features-title">
        <div className="public-inner">
          <p className="page-eyebrow">What you get</p>
          <h2 id="features-title" className="display home__heading">
            Everything for the night itself.
          </h2>
          <ul className="home-features">
            {FEATURES.map((feature) => (
              <li key={feature.title} className="home-feature">
                <span className="home-feature__icon">{feature.icon}</span>
                <h3 className="heading-3 home-feature__title">{feature.title}</h3>
                <p className="home-feature__body">{feature.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <CheckSection />

      <section className="public-inner home-closing" aria-labelledby="closing-title">
        <h2 id="closing-title" className="display home__heading">
          Ready for your next draw?
        </h2>
        <p className="lead home__sub">Pay per event, never a subscription. Checking a draw is free for everyone, on every plan.</p>
        <ul className="home-plans" aria-label="Plans">
          {PLANS.map((plan) => (
            <PlanTicketShort key={plan.name} as="li" plan={plan} />
          ))}
        </ul>
        <p className="home-plans__later">
          {LARGER_EVENTS.question} {LARGER_EVENTS.answer}
        </p>
        <div className="home__actions home__actions--centre">
          <Link to="/sign-in" className={buttonClass('primary', 'large')}>
            Start free
          </Link>
          <Link to="/pricing" className={buttonClass('ghost', 'large')}>
            See pricing
          </Link>
        </div>
      </section>
    </PublicPage>
  )
}

/** "Don't take our word for it": what the audience's check says, printed as a receipt when it
 * scrolls into view. Checking a real draw starts on its own page (``/check``). */
function CheckSection() {
  const { ref, print, key, replay } = useReceiptPrint()
  return (
    <section id="check-a-draw" className="band" aria-labelledby="check-title">
      <div className="public-inner home-proof">
        <div>
          <p className="page-eyebrow">Don’t take our word for it</p>
          <h2 id="check-title" className="display home__heading">
            The audience checks the draw themselves.
          </h2>
          <p className="lead home__sub">
            Scanning the QR code on the projector opens the event’s public record. One tap re-runs every draw on the
            phone and compares it with the winners you announced. If anything differs, it says exactly where.
          </p>
          <div className="home__actions home-proof__actions">
            <Link to={CHECK_A_DRAW} className={buttonClass('primary')}>
              Check a draw
            </Link>
            {replay && (
              <Button variant="secondary" onClick={replay}>
                Replay the example
              </Button>
            )}
          </div>
        </div>
        <Receipt
          key={key}
          ref={ref}
          print={print}
          label="Example: a check on a phone"
          head={[
            <>
              Spring Fair Raffle 2027 <Badge kind="neutral" size="small">Example</Badge>
            </>,
            'Re-run on this phone',
          ]}
          foot={
            <div className="home-verdict">
              <span className="home-verdict__seal">
                <TickIcon size={28} />
              </span>
              <p>
                <strong>Everything checks out</strong>
                Every batch drawn so far gives exactly the published winners.
              </p>
            </div>
          }
        >
          <ReceiptChecks lines={CHECKED} />
        </Receipt>
      </div>
    </section>
  )
}
