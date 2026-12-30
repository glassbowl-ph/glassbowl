import { Link } from 'react-router'

import { TickIcon } from '../components/icons'

import { STEPS, type StepPath, setupPath, stepNumber } from './steps'

/** Where the organiser is in setup. Steps before this one are done and link back, and so are the first
 * ``doneThrough`` steps, so going back to an earlier step keeps the later ones it has done marked and linked;
 * once the list is locked in (``complete``), every step is done and none links back. */
export function Stepper({
  current,
  eventId,
  doneThrough = 0,
}: {
  current: StepPath | 'complete'
  eventId?: string
  /** How many of the first steps are done, wherever the organiser is now. */
  doneThrough?: number
}) {
  const complete = current === 'complete'
  const at = complete ? STEPS.length : stepNumber(current) - 1
  const done = Math.max(at, doneThrough)
  return (
    <nav aria-label="Setup steps">
      <ol className="stepper">
        {STEPS.map((step, index) => {
          const isDone = index < done && index !== at
          const state = isDone ? 'done' : index === at ? 'current' : 'next'
          const marker = (
            <>
              <span className="stepper__marker">{isDone ? <TickIcon /> : index + 1}</span>
              <span className="stepper__name">
                {step.name}
                {isDone && <span className="visually-hidden"> (done)</span>}
              </span>
            </>
          )
          return (
            <li
              key={step.path}
              className={`stepper__step stepper__step--${state}${index === at && index < done ? ' stepper__step--line-done' : ''}`}
              aria-current={index === at ? 'step' : undefined}
            >
              {isDone && eventId && !complete ? <Link to={setupPath(eventId, step.path)}>{marker}</Link> : marker}
              {index < STEPS.length - 1 && (
                <span className="stepper__line" aria-hidden="true">
                  —
                </span>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
