import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { ChevronDownIcon } from '../components/icons'
import { NumberBall } from '../components/public/NumberBall'
import { PublicFooter, PublicNav } from '../components/public/PublicNav'
import { useReducedMotion } from '../lib/useReducedMotion'
import { ExternalLink } from './ExternalLink'
import { HowItWorksStage, STAGE_STEPS } from './HowItWorksStage'
import { SOURCES } from './sources'
import './Explainer.css'

type Step = { title: string; body: string; link?: { label: string; href: string } }

const STEPS: Step[] = [
  {
    title: 'The list is locked in',
    body: 'When the organiser locks in the entries, we publish a fingerprint of the list. If anyone changed a single entry afterwards, the fingerprint would stop matching.',
  },
  {
    title: 'The draw is locked in before its public random number exists',
    body: 'Each batch of winners is tied to a public random number that drand will publish about 10 seconds later (it publishes a new one every 3 seconds). When the batch is locked in, that number doesn’t exist yet, so nobody can know the winners.',
  },
  {
    title: 'The random number comes from outside',
    body: 'It comes from drand, a public randomness service run jointly by independent universities and companies, the League of Entropy. No single member can predict or change it, and each number carries a signature anyone can check.',
    link: { label: 'Visit drand, the source of the random number', href: SOURCES.drand },
  },
  {
    title: 'The number shuffles the list',
    body: 'The number shuffles the entries fairly, like a well-shuffled deck of cards, and the first entries off the top win. The next few are held, in order, as reserves: if a winner isn’t there, the next reserve wins, and the redraw and its reason go on the public record.',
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
    detail: 'No clocks, no device randomness and no decimals. One draw engine runs on the server, in your browser and in the command-line checker, and it must match shared test vectors byte for byte, as must anyone’s own checker.',
  },
]

const DETAIL_LINKS = [
  { label: 'Specification', href: SOURCES.spec },
  { label: 'Draw engine', href: SOURCES.engine },
  { label: 'Command-line checker', href: SOURCES.checker },
  { label: 'Test vectors', href: SOURCES.vectors },
  { label: 'drand', href: SOURCES.drand },
]

/** The story's illustration follows the step crossing the middle of the screen, on screens wide
 * enough to keep the stage beside the steps; on phones the stage sits above them, not sticky, and
 * its arrows alone move it. */
const SIDE_BY_SIDE = '(width > 960px)'
const READING_LINE = '-45% 0px -50% 0px'
/** After an arrow scrolls the page, the steps it passes don't take over for this long. */
const ARROW_SCROLL_MS = 1200
/** Replay shows the step before for a beat, so the bowl sees it, then this step again. */
const REPLAY_BEAT_MS = 60
const REVEAL_STEP = 3

type Story = { step: number; pool: number }

/** Moving to `step`: rewinding past the lift starts a fresh bowl (a new `pool`). */
function moveTo(story: Story, step: number): Story {
  const next = Math.max(0, Math.min(STAGE_STEPS - 1, step))
  if (next === story.step) return story
  const rewound = story.step >= REVEAL_STEP && next < REVEAL_STEP
  return { step: next, pool: rewound ? story.pool + 1 : story.pool }
}

/** The step the story shows, and the ways to change it: the reader's scroll (side by side only),
 * the stage's arrows (which scroll that step into view there) and replay. */
function useStory() {
  const [story, setStory] = useState<Story>({ step: 0, pool: 0 })
  const steps = useRef<(HTMLLIElement | null)[]>([])
  const holdUntil = useRef(0)
  const replay = useRef<ReturnType<typeof setTimeout>>(undefined)
  const reducedMotion = useReducedMotion()

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !window.matchMedia) return
    const media = window.matchMedia(SIDE_BY_SIDE)
    let observer: IntersectionObserver | null = null
    const watch = () => {
      observer?.disconnect()
      observer = null
      if (!media.matches) return
      observer = new IntersectionObserver(
        (entries) => {
          if (performance.now() < holdUntil.current) return
          for (const entry of entries) {
            if (entry.isIntersecting) setStory((current) => moveTo(current, Number((entry.target as HTMLElement).dataset.step)))
          }
        },
        { rootMargin: READING_LINE },
      )
      for (const step of steps.current) if (step) observer.observe(step)
    }
    watch()
    media.addEventListener('change', watch)
    return () => {
      media.removeEventListener('change', watch)
      observer?.disconnect()
    }
  }, [])

  useEffect(() => () => clearTimeout(replay.current), [])

  const goTo = (step: number) => {
    setStory((current) => moveTo(current, step))
    if (!window.matchMedia?.(SIDE_BY_SIDE).matches) return
    holdUntil.current = performance.now() + ARROW_SCROLL_MS
    steps.current[step]?.scrollIntoView?.({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' })
  }

  const replayStep = () => {
    const step = story.step
    if (step === 0) return
    clearTimeout(replay.current)
    setStory((current) => moveTo(current, step - 1))
    replay.current = setTimeout(() => setStory((current) => moveTo(current, step)), REPLAY_BEAT_MS)
  }

  const stepRef = (index: number) => (element: HTMLLIElement | null) => {
    steps.current[index] = element
  }

  return { ...story, goTo, replayStep, stepRef }
}

/** Screens 11.1 and 11.2: how the draw picks its winners, in five plain steps beside an
 * illustration of one batch in the bowl, with the method itself folded away for anyone who wants
 * it. Public, static and pre-rendered: it needs no server. */
export function HowItWorks() {
  const story = useStory()
  return (
    <div className="explainer">
      <PublicNav />
      <main id="main" className="explainer__main">
        <header className="explainer-hero">
          <p className="page-eyebrow">How it works</p>
          <h1 className="hero explainer-hero__title">
            How the draw picks its <em>winners</em>
          </h1>
          <p className="explainer-hero__lead">
            The winners come from a public random number that didn’t exist when the draw was locked in. Nobody can
            know or pick the winners in advance, and every redraw or set-aside batch is on the public record. And
            anyone can re-run the draw to check.
          </p>
        </header>
        <section className="story" aria-label="The draw, step by step">
          <ol className="story__steps">
            {STEPS.map((step, i) => (
              <li
                key={step.title}
                ref={story.stepRef(i)}
                className="story-step"
                data-step={i}
                aria-current={i === story.step ? 'step' : undefined}
              >
                <NumberBall n={i + 1} size="large" current={i === story.step} className="story-step__ball" />
                <div className="story-step__text">
                  <h2 className="story-step__title">{step.title}</h2>
                  <p className="story-step__body">{step.body}</p>
                  {step.link && (
                    <p className="story-step__link">
                      <ExternalLink href={step.link.href}>{step.link.label}</ExternalLink>
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <HowItWorksStage
            step={story.step}
            pool={story.pool}
            stepTitle={STEPS[story.step].title}
            onStep={story.goTo}
            onReplay={story.replayStep}
          />
        </section>
        <section className="method" aria-labelledby="method-title">
          <p className="page-eyebrow">For the curious</p>
          <h2 id="method-title" className="method__title">
            Check the method yourself
          </h2>
          <details className="method__detail">
            <summary>
              <span className="method__icon" aria-hidden="true">
                <ChevronDownIcon size={16} />
              </span>
              <span className="method__detail-title">The full detail</span>
              <span className="method__hint">for anyone who wants to check the method</span>
            </summary>
            <dl className="method__items">
              {DETAILS.map(({ term, formula, detail }) => (
                <div key={term} className="method__item">
                  <dt>{term}</dt>
                  {formula && (
                    <dd>
                      <code className="method__formula">{formula}</code>
                    </dd>
                  )}
                  <dd>{detail}</dd>
                </div>
              ))}
            </dl>
            <ul className="method__links">
              {DETAIL_LINKS.map(({ label, href }) => (
                <li key={label}>
                  <ExternalLink href={href}>{label}</ExternalLink>
                </li>
              ))}
            </ul>
          </details>
          <p className="explainer-next">
            More questions? <Link to="/faq">Read the FAQ →</Link>
          </p>
        </section>
      </main>
      <PublicFooter />
    </div>
  )
}
