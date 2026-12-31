import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'

import { PublicPage } from '../../components/public/PublicPage'
import './Legal.css'

/** The frame of a legal page (privacy, terms, data processing terms): public and static, so it
 * never wakes the API. */
export function LegalPage({ eyebrow, title, lead, updated, children }: {
  eyebrow: string
  title: string
  lead: ReactNode
  updated: string
  children: ReactNode
}) {
  return (
    <PublicPage className="legal">
      <div className="public-inner legal__column">
        <header className="legal__hero">
          <p className="legal__eyebrow">{eyebrow}</p>
          <h1 className="legal__headline">{title}</h1>
          <p className="legal__lead">{lead}</p>
          <p className="legal__updated">Last updated {updated}</p>
        </header>
        <LegalContents>{children}</LegalContents>
        <div className="legal__body">{children}</div>
      </div>
    </PublicPage>
  )
}

type SectionProps = { id: string; title: string; children: ReactNode }

/** The page's contents: a link to each ``Section`` among ``children``. The pages pass their
 * sections directly; one wrapped in a fragment or another element wouldn't be listed (the legal
 * pages' test would catch it). */
function LegalContents({ children }: { children: ReactNode }) {
  const sections = Children.toArray(children).filter(
    (child): child is ReactElement<SectionProps> => isValidElement(child) && child.type === Section,
  )
  return (
    <nav className="legal__contents" aria-label="Contents">
      <p className="legal__contents-title" aria-hidden="true">
        Contents
      </p>
      {/* role="list": Safari drops the list's semantics once its bullets are styled away. */}
      <ul role="list">
        {sections.map(({ props }) => (
          <li key={props.id}>
            <a href={`#${props.id}`}>{props.title}</a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** One numbered-free section of a legal page, labelled by its heading. */
export function Section({ id, title, children }: SectionProps) {
  return (
    <section className="legal-section" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  )
}
