import { type RefObject, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { PlusIcon } from '../components/icons'
import { NumberBall } from '../components/public/NumberBall'
import { PublicFooter, PublicNav } from '../components/public/PublicNav'
import { buttonClass } from '../components/ui/buttonClass'
import { Button } from '../components/ui/Button'
import { ExternalLink } from './ExternalLink'
import { FAQ_GROUPS } from './faqQuestions'
import './Explainer.css'

/** The group being read is the one crossing this band of the screen. */
const READING_LINE = '-30% 0px -60% 0px'

const QUESTIONS = FAQ_GROUPS.flatMap((group) => group.questions.map(({ question }) => question))
/** The first question of each group starts open. */
const FIRST_OPEN = new Set(FAQ_GROUPS.map((group) => group.questions[0].question))

const slug = (title: string) => `faq-${title.toLowerCase().replaceAll(' ', '-')}`

/** Which group is being read: the first until the reader scrolls (and on the server). */
function useGroupInView(sections: RefObject<(HTMLElement | null)[]>) {
  const [current, setCurrent] = useState(0)
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setCurrent(sections.current.indexOf(entry.target as HTMLElement))
        }
      },
      { rootMargin: READING_LINE },
    )
    for (const section of sections.current) if (section) observer.observe(section)
    return () => observer.disconnect()
  }, [sections])
  return current
}

/** Screens 12.1 and 12.2: short answers about the draw, as two groups of questions that open in
 * place, the first of each open, with a small index of the groups and a way to open them all.
 * Public, static and pre-rendered: it needs no server. */
export function Faq() {
  const [open, setOpen] = useState<ReadonlySet<string>>(FIRST_OPEN)
  const sections = useRef<(HTMLElement | null)[]>([])
  const current = useGroupInView(sections)
  const allOpen = QUESTIONS.every((question) => open.has(question))

  const toggle = (question: string, isOpen: boolean) =>
    setOpen((was) => {
      if (was.has(question) === isOpen) return was
      const next = new Set(was)
      if (isOpen) next.add(question)
      else next.delete(question)
      return next
    })

  return (
    <div className="explainer">
      <PublicNav />
      <main id="main" className="explainer__main">
        <header className="explainer-hero">
          <p className="page-eyebrow">FAQ</p>
          <h1 className="hero explainer-hero__title">Questions about the draw</h1>
          <p className="explainer-hero__lead">Short answers to what people ask before they trust a raffle.</p>
          <p className="explainer-hero__link">
            <Link to="/how-it-works">Read how the draw works →</Link>
          </p>
        </header>
        <div className="faq">
          <nav className="faq-index" aria-label="Groups of questions">
            <p className="faq-index__title">Jump to</p>
            <ol>
              {FAQ_GROUPS.map((group, i) => (
                <li key={group.title}>
                  <a href={`#${slug(group.title)}`} aria-current={i === current ? 'true' : undefined}>
                    <span className="faq-index__n" aria-hidden="true">
                      {i + 1}
                    </span>
                    {group.title}
                    <span className="faq-index__count" aria-hidden="true">
                      {group.questions.length}
                    </span>
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <div className="faq__questions">
            <div className="faq__tools">
              <Button variant="ghost" size="small" onClick={() => setOpen(allOpen ? new Set() : new Set(QUESTIONS))}>
                {allOpen ? 'Close all' : 'Open all'}
              </Button>
            </div>
            {FAQ_GROUPS.map((group, g) => (
              <section
                key={group.title}
                ref={(element) => {
                  sections.current[g] = element
                }}
                id={slug(group.title)}
                className="faq-group"
                aria-labelledby={`${slug(group.title)}-title`}
              >
                <h2 id={`${slug(group.title)}-title`} className="faq-group__title">
                  <NumberBall n={g + 1} />
                  {group.title}
                </h2>
                <div className="faq-group__questions">
                  {group.questions.map(({ question, answer, link }) => (
                    <details
                      key={question}
                      className="faq-item"
                      open={open.has(question)}
                      onToggle={(event) => toggle(question, event.currentTarget.open)}
                    >
                      <summary>
                        <span className="faq-item__icon" aria-hidden="true">
                          <PlusIcon size={14} />
                        </span>
                        <span className="faq-item__question">{question}</span>
                      </summary>
                      <div className="faq-item__answer">
                        <p>{answer}</p>
                        {link && (
                          <p>
                            <ExternalLink href={link.href}>{link.label}</ExternalLink>
                          </p>
                        )}
                      </div>
                    </details>
                  ))}
                </div>
              </section>
            ))}
            <div className="faq-next">
              <span>Want the whole method?</span>
              <Link to="/how-it-works" className={buttonClass('secondary')}>
                Read how it works →
              </Link>
            </div>
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  )
}
