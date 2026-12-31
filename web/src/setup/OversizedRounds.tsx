import { Link } from 'react-router'

import { WarningIcon } from '../components/icons'

import { type Oversized, oversizedWords } from './rounds'
import { setupPath } from './steps'

/** A warning for each round asking for more winners than the list can give, with a way back to the
 * rounds: the lock refuses them. */
export function OversizedRounds({ eventId, oversized }: { eventId: string; oversized: readonly Oversized[] }) {
  return oversized.map((round) => (
    <p key={round.number} className="callout callout--warning oversized-round" role="status">
      <WarningIcon />
      <span>
        {oversizedWords(round)} <Link to={setupPath(eventId, 'rounds')}>Edit rounds</Link>
      </span>
    </p>
  ))
}
