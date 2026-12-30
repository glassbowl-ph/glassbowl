import { useContext } from 'react'

import { Bowl } from '../components/bowl/Bowl'
import { formatCount, plural } from '../lib/counts'

import { SetupContext } from './context'
import { idRange } from './ids'
import { FREE_ENTRIES, PLAN_NAMES, planName } from './plan'
import { type StepPath, stepNumber } from './steps'

/** The same balls every time for the same list, so the card doesn't reshuffle between steps. */
const BOWL_SEED = 11

/** The bowl beside the setup steps: as many balls as the list has (up to the small bowl's cap), how
 * many entries that is, and how much of the plan it uses. Still: it repaints with a new count, with
 * no fill animation (the motif rule: the pool moves only while waiting for a draw). A new event,
 * before it's created, has an empty bowl on Free. On the columns step, a file read but not imported
 * yet counts. */
export function YourBowl({ step }: { step: StepPath }) {
  const setup = useContext(SetupContext)
  const pending = step === 'columns' ? (setup?.upload ?? null) : null
  const total = pending ? pending.inspection.rows : (setup?.list.total ?? 0)
  const limit = setup ? setup.event.limits.entries : FREE_ENTRIES
  const plan = setup ? planName(setup.event) : PLAN_NAMES.FREE
  const over = total > limit
  const list = setup?.list
  const note = pending
    ? `Read from ${pending.file.name}, not imported yet`
    : total === 0
      ? `Empty for now. Your entries go in at step ${stepNumber('entries')}.`
      : list?.first && list.last
        ? `IDs ${idRange(list.first, list.last)}`
        : null

  return (
    <aside className={over ? 'your-bowl surface-card your-bowl--over' : 'your-bowl surface-card'} aria-labelledby="your-bowl-title">
      <h2 id="your-bowl-title" className="label label--wide muted your-bowl__title">
        Your bowl
      </h2>
      <div className="your-bowl__stage">
        <Bowl size="mark" phase="idle" entries={total} seed={BOWL_SEED} className="your-bowl__bowl" />
      </div>
      <div className="your-bowl__text">
        <p className="your-bowl__count">
          <span className="your-bowl__number">{formatCount(total)}</span>
          <span className="your-bowl__unit">{plural(total, 'entry', 'entries')}</span>
        </p>
        {note && <p className="your-bowl__note">{note}</p>}
        <div className="your-bowl__meter">
          <span className="meter" aria-hidden="true">
            <span style={{ width: `${Math.min(100, (total / limit) * 100)}%` }} />
          </span>
          <p className="your-bowl__plan">
            <span className="your-bowl__used">
              {over ? `${formatCount(total - limit)} over` : `${formatCount(total)} of ${formatCount(limit)}`}
            </span>
            <span>{plan}</span>
          </p>
        </div>
      </div>
    </aside>
  )
}
