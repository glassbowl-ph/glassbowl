import { PageMain } from '../components/PageMain'
import { Skeleton } from '../components/PageStatus'
import { STEPS } from './steps'
import './setup.css'

/** A setup step's shape while the event loads (``StepPage``): the stepper, the heading, a few
 * fields and the Your bowl card, as placeholders, so nothing jumps when the step arrives. */
export function SetupLoading({ sample = false }: { sample?: boolean }) {
  // A catalogue sample (/design) sits in the catalogue's main, so it is a named group instead.
  const Main = sample ? 'div' : PageMain
  return (
    <Main className="page setup" role={sample ? 'group' : undefined} aria-busy="true" aria-label="Loading the event">
      <div className="setup__layout">
        <div className="setup__main">
          <div className="stepper">
            {STEPS.map(({ path }) => (
              <Skeleton key={path} width={96} height={24} />
            ))}
          </div>
          <div className="setup__form">
            <div className="setup__heading">
              <Skeleton width={160} height={12} />
              <Skeleton width="70%" height={46} />
              <Skeleton width="90%" height={16} />
            </div>
            {[0, 1, 2].map((field) => (
              <Skeleton key={field} width="100%" height={64} />
            ))}
          </div>
        </div>
        <div className="your-bowl surface-card">
          <Skeleton width={80} height={12} />
          <Skeleton width="100%" height={200} />
        </div>
      </div>
    </Main>
  )
}
