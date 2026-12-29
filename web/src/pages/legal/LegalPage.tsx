import type { ReactNode } from 'react'

import { PoolBand } from '../../components/PoolMotif'
import { PublicFooter, PublicNav } from '../../components/public/PublicNav'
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
    <div className="legal">
      <PublicNav />
      <main id="main" className="legal__main">
        <header className="legal__hero">
          <p className="legal__eyebrow">{eyebrow}</p>
          <h1 className="legal__headline">{title}</h1>
          <p className="legal__lead">{lead}</p>
          <p className="legal__updated">Last updated {updated}</p>
        </header>
        <div className="legal__body">{children}</div>
      </main>
      <PoolBand className="legal__pool" />
      <PublicFooter />
    </div>
  )
}

/** One numbered-free section of a legal page, labelled by its heading. */
export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="legal-section" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  )
}
