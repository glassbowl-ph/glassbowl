import type { ComponentType } from 'react'

import { Lockup } from '../components/Logo'
import { usePageTitle } from '../seo/title'
import type { Theme } from '../theme/theme'
import { BowlProjectors, BowlSection } from './design/BowlSection'
import { ConsoleStrip } from './design/ConsoleStrip'
import { DrawSection } from './design/DrawSection'
import { Foundations } from './design/Foundations'
import { PiecesSection } from './design/PiecesSection'
import { ProjectorStrip } from './design/ProjectorStrip'
import { PublicSection } from './design/PublicSection'
import { StatesSection } from './design/StatesSection'
import './DesignPreview.css'
import { PageMain } from '../components/PageMain'

/** The sections shown in both theme columns, in order. Each takes the column's theme, for ids
 * and names that must differ between the two copies. */
const SECTIONS: ComponentType<{ theme: Theme }>[] = [
  Foundations,
  BowlSection,
  PiecesSection,
  DrawSection,
  PublicSection,
  StatesSection,
]

/** ``/design``: every base component in both themes, for checking against the Penpot board.
 * Internal: nothing links here, and it needs no account or server. */
export function DesignPreview() {
  usePageTitle('Design preview')
  return (
    <PageMain className="preview">
      <header className="preview__intro">
        <Lockup />
        <h1 className="heading-1">Design system</h1>
        <p className="muted">
          Tokens and base components from the Penpot “1 · Components” board. The left column
          is always light; the right is always dark.
        </p>
      </header>
      <div className="preview__themes">
        <section className="preview__theme theme-light" aria-label="Light theme">
          <Sections theme="light" />
        </section>
        <section className="preview__theme theme-dark" aria-label="Dark theme">
          <Sections theme="dark" />
        </section>
      </div>
      <ProjectorStrip />
      <BowlProjectors />
      <ConsoleStrip />
    </PageMain>
  )
}

function Sections({ theme }: { theme: Theme }) {
  return SECTIONS.map((Section, index) => <Section key={index} theme={theme} />)
}
