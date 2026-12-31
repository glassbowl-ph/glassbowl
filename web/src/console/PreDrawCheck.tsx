import { VerifiedIcon, WarningIcon } from '../components/icons'

import type { Check, CheckResults } from './checks'

/** Screen 4.1's check list. The presenter row has no button of its own: Open presenter window is
 * always at the top of the console. */
export function PreDrawCheck({ results }: { results: CheckResults }) {
  return (
    <ul className="checks" aria-label="Pre-draw check" aria-live="polite">
      <CheckRow check={results.device} />
      <CheckRow check={results.beacon} />
      <CheckRow check={results.presenter} />
    </ul>
  )
}

function CheckRow({ check }: { check: Check }) {
  return (
    <li className={`check check--${check.outcome}`}>
      <span className="check__icon">
        {check.outcome === 'ok' ? <VerifiedIcon size={24} /> : check.outcome === 'warning' ? <WarningIcon /> : null}
      </span>
      <div className="check__text">
        <p className="check__title">{check.title}</p>
        {check.detail && <p className="small muted">{check.detail}</p>}
      </div>
    </li>
  )
}
