import { Link } from 'react-router'

import { ChevronDownIcon } from '../components/icons'
import { PoolBand } from '../components/PoolMotif'
import { PublicFooter, PublicNav } from '../components/public/PublicNav'
import { ExternalLink } from './ExternalLink'
import { SOURCES } from './sources'
import './Explainer.css'

type Step = { title: string; body: string; link?: { label: string; href: string } }

const STEPS: Step[] = [
  {
    title: 'The list is locked in',
    body: 'When the organiser locks in the entries, we publish a fingerprint of the list. If anyone changed a single entry afterwards, the fingerprint would stop matching.',
  },
  {
    title: 'The draw is locked in before its random number exists',
    body: 'Each batch of winners is tied to a random number that a public service will publish about 10 seconds later. When the batch is locked in, that number doesn’t exist yet, so nobody can know the winners.',
  },
  {
    title: 'The random number comes from outside',
    body: 'It comes from drand, a public randomness service run jointly by independent universities and companies, the League of Entropy. No single member can predict or change it, and each number carries a signature anyone can check.',
    link: { label: 'Visit drand, the source of the random number', href: SOURCES.drand },
  },
  {
    title: 'The number shuffles the list',
    body: 'The number shuffles the entries fairly, like a well-shuffled deck of cards, and the first entries off the top win. The next few are held, in order, as reserves for redraws.',
  },
  {
    title: 'Anyone can check',
    body: 'Scan the QR code on the projector and your phone re-runs the same steps, with the same list and the same public number. It gets the same winners, or shows exactly where something differs.',
  },
]

type Detail = { term: string; formula?: string; detail: string }

const DETAILS: Detail[] = [
  {
    term: 'The list’s fingerprint',
    detail: 'A Merkle root over every entry in its locked-in order. Each leaf holds the entry’s public ID and a SHA-256 of its private columns, so names are never published, but changing, adding or reordering any entry changes the root. Each batch commits to the root of the entries still eligible for it.',
  },
  {
    term: 'The commitment',
    detail: 'For each batch: the event, round and batch, the list’s fingerprint and size, how many winners and reserves to draw, whether earlier winners are left out, the chosen drand quicknet round, and the previous commitment’s hash. Its SHA-256, over canonical JSON (RFC 8785), chains every batch to the one before.',
  },
  {
    term: 'The random number',
    detail: 'drand quicknet’s BLS signature for the committed round, checked against quicknet’s public key. The random number is the SHA-256 of that signature.',
  },
  {
    term: 'The seed',
    formula: 'SHA-256("glassbowl-draw/v1" || random number || commitment hash)',
    detail: 'Mixing in the commitment means two draws that use the same public number still get unrelated seeds.',
  },
  {
    term: 'A stream of numbers',
    formula: 'HMAC-SHA256(seed, u64be(i)), i = 0, 1, 2 …',
    detail: 'Block i is the HMAC-SHA256 of the counter i, as an 8-byte big-endian number, keyed with the seed. Each block gives four 64-bit numbers, and the counter keeps going, so the stream never runs out.',
  },
  {
    term: 'Picking without bias',
    detail: 'To pick 1 of n, any number in the small leftover range at the top is thrown away and the next one used (rejection sampling), so low positions get no edge. It’s like re-rolling a 5 or 6 when using a die to choose among 4 people.',
  },
  {
    term: 'The shuffle',
    detail: 'A partial Fisher–Yates shuffle over the list in its locked-in order: every entry is equally likely to land in each place. The first places are the winners; the next are reserves, in order.',
  },
  {
    term: 'Same answer everywhere',
    detail: 'No clocks, no device randomness and no decimals. Two separate versions, in Python and in the browser, must match shared test vectors byte for byte.',
  },
]

const DETAIL_LINKS = [
  { label: 'Specification', href: SOURCES.spec },
  { label: 'Draw engine', href: SOURCES.engine },
  { label: 'Command-line checker', href: SOURCES.checker },
  { label: 'Test vectors', href: SOURCES.vectors },
  { label: 'drand', href: SOURCES.drand },
]

/** Screens 11.1 and 11.2: how the draw picks its winners, in five plain steps, with the method
 * itself folded away for anyone who wants it. Public, and needs no server. */
export function HowItWorks() {
  return (
    <div className="explainer">
      <PublicNav />
      <main className="explainer__main">
        <header className="explainer__hero">
          <p className="explainer__eyebrow">How it works</p>
          <h1 className="explainer__headline">How the draw picks its winners</h1>
          <p className="explainer__lead">
            The winners come from a public random number that didn’t exist when the draw was locked in, so nobody can
            choose them, not even the organiser. And anyone can re-run the draw to check.
          </p>
        </header>
        <ol className="explainer__steps">
          {STEPS.map((step, i) => (
            <li key={step.title} className="explainer-step">
              <span className="explainer-step__number" aria-hidden="true">
                {i + 1}
              </span>
              <div className="explainer-step__text">
                <h2 className="explainer-step__title">{step.title}</h2>
                <p className="explainer-step__body">{step.body}</p>
                {step.link && (
                  <p className="explainer-step__link">
                    <ExternalLink href={step.link.href}>{step.link.label}</ExternalLink>
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
        <details className="explainer-card explainer-detail">
          <summary>
            <ChevronDownIcon size={20} />
            <span className="explainer-card__title">The full detail</span>
            <span className="explainer-detail__hint">for anyone who wants to check the method</span>
          </summary>
          <dl className="explainer-detail__items">
            {DETAILS.map(({ term, formula, detail }) => (
              <div key={term} className="explainer-detail__item">
                <dt>{term}</dt>
                {formula && (
                  <dd>
                    <code className="explainer-detail__formula">{formula}</code>
                  </dd>
                )}
                <dd className="explainer-detail__text">{detail}</dd>
              </div>
            ))}
          </dl>
          <ul className="explainer-detail__links">
            {DETAIL_LINKS.map(({ label, href }) => (
              <li key={label}>
                <ExternalLink href={href}>{label}</ExternalLink>
              </li>
            ))}
          </ul>
        </details>
        <p className="explainer__next">
          <span>More questions?</span> <Link to="/faq">Read the FAQ →</Link>
        </p>
      </main>
      <PoolBand className="explainer__pool" />
      <PublicFooter />
    </div>
  )
}
