import { PoolMotif } from '../../components/PoolMotif'
import { ProjectorWinner, ProjectorWinnerGrid, ProofStrip } from '../../components/presenter/Projector'
import { GRID, WINNERS } from './samples'

/** The presenter's pieces at 40% of a large display, on the dark stage. */
export function ProjectorStrip() {
  return (
    <section className="preview__projector theme-dark" aria-label="Presenter, large display">
      <h2 className="label muted">Presenter · large display (at 40%)</h2>
      <div className="projector preview__screen">
        <ProjectorWinner winner={WINNERS[0]} />
        <PoolMotif className="preview__pool" />
      </div>
      <div className="projector preview__screen">
        <ProjectorWinnerGrid winners={GRID} />
      </div>
      <div className="projector">
        <ProofStrip checkUrl="https://glassbowl.app/v/3f2b8c1e-9a4d-4e7f-b6c2-1d5e8f9a0b3c" />
      </div>
    </section>
  )
}
