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
import { PoolBand } from '../components/PoolMotif'
import { PublicFooter, PublicNav } from '../components/public/PublicNav'
import { buttonClass } from '../components/ui/buttonClass'
import { EVENT_PASS_ENTRIES, EVENT_PASS_PRICE, FREE_ENTRIES } from '../setup/plan'
import { HomePreview } from './HomePreview'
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
    body: 'Someone not there? The next in the locked-in order wins, so nobody picks the replacement. Every redraw is recorded with its reason.',
  },
  {
    icon: <QrIcon size={24} />,
    title: 'A public record',
    body: 'Each event gets a page anyone can open from a QR code: every round, batch, redraw and void, updated as you go.',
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

const CHECKED = ['The entry list matches its fingerprint', '6 random numbers, all genuine and signed', '17 winners, in the same order']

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
          <div className="home-hero__pitch home-in">
            <p className="home__eyebrow">Raffle draws for events</p>
            <h1 id="home-title" className="home-hero__title">
              Draw winners everyone can check.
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
          <HomePreview />
        </section>

        <section id="how-it-works" className="home-band home-band--surface" aria-labelledby="how-title">
          <div className="home__inner">
            <p className="home__eyebrow">How it works</p>
            <h2 id="how-title" className="home__heading">
              Fair by design, not by promise.
            </h2>
            <p className="home__sub">The winners can’t be known or picked before they’re drawn, and every draw can be checked.</p>
            <ol className="home-steps">
              {STEPS.map((step, i) => (
                <li key={step.title} className="home-step home-reveal">
                  <p className="home-step__label">
                    <span className="home-step__icon">{step.icon}</span>
                    Step {i + 1}
                  </p>
                  <h3 className="home-step__title">{step.title}</h3>
                  <p className="home-step__body">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="home-band" aria-labelledby="features-title">
          <div className="home__inner">
            <p className="home__eyebrow">What you get</p>
            <h2 id="features-title" className="home__heading">
              Everything for the night itself.
            </h2>
            <ul className="home-features">
              {FEATURES.map((feature) => (
                <li key={feature.title} className="home-feature home-reveal">
                  <span className="home-feature__icon">{feature.icon}</span>
                  <h3 className="home-feature__title">{feature.title}</h3>
                  <p className="home-feature__body">{feature.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="check-a-draw" className="home-band home-band--tint" aria-labelledby="check-title">
          <div className="home__inner home-proof">
            <div>
              <p className="home__eyebrow">Don’t take our word for it</p>
              <h2 id="check-title" className="home__heading">
                The audience checks the draw themselves.
              </h2>
              <p className="home-proof__text">
                Scanning the QR code on the projector opens the event’s public record. One tap re-runs every draw on the
                phone and compares it with the winners you announced. If anything differs, it says exactly where.
              </p>
            </div>
            <figure className="home-result home-reveal" aria-label="A check on a phone">
              <div className="home-result__verdict">
                <VerifiedIcon size={28} />
                <p className="home-result__title">Everything checks out</p>
                <p>All 6 batches give exactly the published winners.</p>
              </div>
              <ul className="home-result__lines">
                {CHECKED.map((line) => (
                  <li key={line}>
                    <TickIcon size={16} />
                    {line}
                  </li>
                ))}
              </ul>
            </figure>
          </div>
        </section>

        <section className="home-closing" aria-labelledby="closing-title">
          <h2 id="closing-title" className="home-closing__title">
            Ready for your next draw?
          </h2>
          <p className="home__sub">
            Free up to {count(FREE_ENTRIES)} entries. Up to {count(EVENT_PASS_ENTRIES)}: {EVENT_PASS_PRICE} per event,
            paid once.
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
      <PoolBand className="home__pool" />
      <PublicFooter />
    </div>
  )
}
