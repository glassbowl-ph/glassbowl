import { useEffect } from 'react'
import { Link, useLocation } from 'react-router'

import {
  BatchIcon,
  LockIcon,
  ProjectorIcon,
  QrIcon,
  RandomNumberIcon,
  RedrawIcon,
  TicketIcon,
  TickIcon,
  UploadIcon,
  VerifiedIcon,
} from '../components/icons'
import { PlanTicket } from '../components/public/PlanTicket'
import { LARGER_EVENTS, PLANS } from '../components/public/plans'
import { PublicFooter, PublicNav } from '../components/public/PublicNav'
import { Receipt, ReceiptChecks } from '../components/public/Receipt'
import { useReceiptPrint } from '../components/public/useReceiptPrint'
import { Badge } from '../components/ui/Badge'
import { buttonClass } from '../components/ui/buttonClass'
import { Button } from '../components/ui/Button'
import { FREE_ENTRIES } from '../setup/plan'
import { HomeDemo } from './HomeDemo'
import './Home.css'

const count = (n: number) => n.toLocaleString('en-US')

const STEPS = [
  {
    icon: <LockIcon size={20} />,
    title: 'Lock in your list',
    body: 'Upload your entries from a spreadsheet. Once you lock the list in, it can’t change, and its fingerprint is published.',
  },
  {
    icon: <RandomNumberIcon size={20} />,
    title: 'A public random number',
    body: 'Each batch is locked in before its random number exists. Nobody controls that number, so nobody can choose the winners.',
  },
  {
    icon: <VerifiedIcon size={20} />,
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
    body: `Free up to ${count(FREE_ENTRIES)} entries. Bigger events buy one Event Pass, with no subscription to cancel later.`,
  },
]

/** The example check: the demo event's lines, as a phone shows them. */
const CHECKED = [
  'The entry list matches its fingerprint (9f3c…7b14)',
  '6 public random numbers from drand, all genuine and signed',
  '13 winners, in the same order',
]

/** Scrolls to the section the address names (``/#how-it-works``), which the router leaves alone. */
function useHashScroll() {
  // On the location's key, not the hash: following the same #link again still scrolls.
  const { hash, key } = useLocation()
  useEffect(() => {
    if (hash) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView()
  }, [hash, key])
}

/** Screen 8.1: the public home page. Static, like pricing: it needs no account and no server, so
 * a visitor never wakes the API or the database. */
export function Home() {
  useHashScroll()
  return (
    <div className="home">
      <PublicNav />
      <main id="main">
        <section className="home-hero" aria-labelledby="home-title">
          <div className="home-hero__pitch">
            <p className="page-eyebrow">Raffle draws for events</p>
            <h1 id="home-title" className="hero home-hero__title">
              Draw winners <em>everyone</em> can check.
            </h1>
            <p className="home-hero__lead">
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
            <p className="home-hero__note">Free up to {count(FREE_ENTRIES)} entries. No card needed.</p>
          </div>
          <HomeDemo />
        </section>

        <section id="how-it-works" className="home-band home-band--tinted" aria-labelledby="how-title">
          <div className="home__inner">
            <p className="page-eyebrow">How it works</p>
            <h2 id="how-title" className="display home__heading">
              Fair by design, not by promise.
            </h2>
            <p className="home__sub">The winners can’t be known or picked before they’re drawn, and every draw can be checked.</p>
            <ol className="home-steps">
              {STEPS.map((step, i) => (
                <li key={step.title} className="home-step">
                  <p className="home-step__label">
                    <span className="home-step__icon">{step.icon}</span>
                    Step {i + 1}
                  </p>
                  <h3 className="heading-3 home-step__title">{step.title}</h3>
                  <p className="home-step__body">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="home-band" aria-labelledby="features-title">
          <div className="home__inner">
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

        <section className="home-closing" aria-labelledby="closing-title">
          <h2 id="closing-title" className="display home__heading">
            Ready for your next draw?
          </h2>
          <p className="home__sub">Pay per event, never a subscription. Checking a draw is free for everyone, on every plan.</p>
          <ul className="home-plans" aria-label="Plans">
            {PLANS.map((plan) => (
              <PlanTicket key={plan.name} as="li" plan={plan} layout="short" nameAs="p" />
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
      </main>
      <PublicFooter />
    </div>
  )
}

/** "Don't take our word for it": what the audience's check says, printed as a receipt when it
 * scrolls into view. The nav's "Check a draw" lands here. */
function CheckSection() {
  const { ref, print, key, replay } = useReceiptPrint()
  return (
    <section id="check-a-draw" className="home-band home-band--tinted" aria-labelledby="check-title">
      <div className="home__inner home-proof">
        <div>
          <p className="page-eyebrow">Don’t take our word for it</p>
          <h2 id="check-title" className="display home__heading">
            The audience checks the draw themselves.
          </h2>
          <p className="home__sub">
            Scanning the QR code on the projector opens the event’s public record. One tap re-runs every draw on the
            phone and compares it with the winners you announced. If anything differs, it says exactly where.
          </p>
          {replay && (
            <div className="home__actions home-proof__actions">
              <Button variant="secondary" onClick={replay}>
                Replay the example
              </Button>
            </div>
          )}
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
