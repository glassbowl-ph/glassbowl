import { ProjectorWinner, ProjectorWinnerGrid } from '../../components/presenter/Projector'
import { UnavailableScreen } from '../../presenter/Screens'
import { GRID, WINNERS } from './samples'
import '../../presenter/presenter.css'

/** The presenter's pieces at 40% of a large display, on the dark stage: winners, and an event
 * that won't open. */
export function ProjectorStrip() {
  return (
    <section className="preview__projector theme-dark" aria-label="Presenter, large display">
      <h2 className="label muted">Presenter · large display (at 40%)</h2>
      <div className="projector preview__screen">
        <ProjectorWinner winner={WINNERS[0]} />
      </div>
      <div className="projector preview__screen">
        <ProjectorWinnerGrid winners={GRID} />
      </div>
      <div className="projector preview__screen">
        <UnavailableScreen sample />
      </div>
    </section>
  )
}
