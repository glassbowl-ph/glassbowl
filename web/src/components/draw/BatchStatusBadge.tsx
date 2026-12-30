import { Badge, type BadgeKind } from '../ui/Badge'
import { type BatchDisplayStatus, batchStatusLabel, redrawsLabel } from './words'

import './draw.css'

const KINDS: Record<BatchDisplayStatus, BadgeKind> = {
  drawn: 'drawn',
  locked: 'locked',
  aside: 'aside',
  next: 'neutral',
  mismatch: 'void',
}

/** A batch's status as a badge ("Drawn", "Locked in", "Set aside", …), with a neutral redraw count
 * beside a drawn one. ``detail`` follows the status in the same badge: "Set aside · arrived late". */
export function BatchStatusBadge({
  status,
  redraws = 0,
  detail,
}: {
  status: BatchDisplayStatus
  redraws?: number
  detail?: string
}) {
  const label = batchStatusLabel(status)
  return (
    <span className="batch-status">
      <Badge kind={KINDS[status]} size="small">
        {detail ? `${label} · ${detail}` : label}
      </Badge>
      {status === 'drawn' && redraws > 0 && (
        <Badge kind="redraw" size="small">
          {redrawsLabel(redraws)}
        </Badge>
      )}
    </span>
  )
}
