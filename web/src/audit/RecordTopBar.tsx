import { Link } from 'react-router'

import { InfoIcon } from '../components/icons'
import { Symbol } from '../components/Logo'
import { HOW_IT_WORKS } from '../components/public/sections'
import { ThemeToggle } from '../theme/ThemeToggle'

/** The public record's own slim top bar, on the public pages' column: the mark, the event's name
 * (``null`` leaves it out), "How this works" and the theme toggle. */
export function RecordTopBar({ eventName }: { eventName: string | null }) {
  return (
    <header className="audit-top">
      <div className="audit-top__inner public-inner">
        <Link to="/" className="audit-top__place" aria-label="Glassbowl home">
          <Symbol size={24} />
          <span className="audit-top__word">glassbowl</span>
        </Link>
        {eventName && (
          <>
            <span className="audit-top__slash" aria-hidden="true">
              /
            </span>
            <span className="audit-top__event">{eventName}</span>
          </>
        )}
        <Link to={HOW_IT_WORKS} className="audit-top__how">
          <InfoIcon size={16} />
          How this works
        </Link>
        <ThemeToggle />
      </div>
    </header>
  )
}
