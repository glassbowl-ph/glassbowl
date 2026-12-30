import { ProjectorWinner, ProjectorWinnerGrid } from '../../components/presenter/Projector'
import { GRID, WINNERS } from './samples'

/** The presenter's pieces at 40% of a large display, on the dark stage. */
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
    </section>
  )
}
