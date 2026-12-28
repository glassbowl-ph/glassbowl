import type { EventSummary } from '../api'
import { Badge } from '../components/ui/Badge'

import { planName } from './plan'

/** The event's plan as a badge: grey for Free, teal for a paid plan. With
 * ``withLimit``, it says how many entries the plan takes ("Event Pass · up to 3,000"). */
export function PlanBadge({ event, withLimit = false }: { event: EventSummary; withLimit?: boolean }) {
  const name = planName(event)
  return (
    <Badge kind={event.plan === 'FREE' ? 'free' : 'pass'} size="small">
      {withLimit ? `${name} · up to ${event.limits.entries.toLocaleString('en-US')}` : name}
    </Badge>
  )
}
