import { Link } from 'react-router'

import { ChevronDownIcon } from '../components/icons'
import { PoolBand } from '../components/PoolMotif'
import { PublicFooter, PublicNav } from '../components/public/PublicNav'
import { ExternalLink } from './ExternalLink'
import { FAQ_GROUPS } from './faqQuestions'
import './Explainer.css'

/** Screens 12.1 and 12.2: short answers about the draw, as two groups of questions that open in
 * place, the first of each open. Public, and needs no server. */
export function Faq() {
  return (
    <div className="explainer">
      <PublicNav />
      <main className="explainer__main">
        <header className="explainer__hero">
          <p className="explainer__eyebrow">FAQ</p>
          <h1 className="explainer__headline">Questions about the draw</h1>
          <p className="explainer__lead">Short answers to what people ask before they trust a raffle.</p>
          <p className="explainer__hero-link">
            <Link to="/how-it-works">Read how the draw works →</Link>
          </p>
        </header>
        {FAQ_GROUPS.map((group) => (
          <section key={group.title} className="faq-group" aria-labelledby={slug(group.title)}>
            <h2 id={slug(group.title)} className="faq-group__title">
              {group.title}
            </h2>
            {group.questions.map(({ question, answer, link }, i) => (
              <details key={question} className="explainer-card faq-item" open={i === 0}>
                <summary>
                  <ChevronDownIcon size={20} />
                  <span className="explainer-card__title">{question}</span>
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
          </section>
        ))}
        <p className="explainer__next">
          <span>Want the whole method?</span> <Link to="/how-it-works">Read how it works →</Link>
        </p>
      </main>
      <PoolBand className="explainer__pool" />
      <PublicFooter />
    </div>
  )
}

const slug = (title: string) => `faq-${title.toLowerCase().replaceAll(' ', '-')}`
