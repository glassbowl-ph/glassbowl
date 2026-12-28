import type { ReactNode } from 'react'

import { batchStatusLabel } from '../draw/words'

export type BadgeKind =
  | 'verified'
  | 'drawn'
  | 'void'
  | 'aside'
  | 'pending'
  | 'redraw'
  | 'live'
  | 'free'
  | 'pass'
  | 'locked'
  | 'neutral'

const LABELS: Record<BadgeKind, string> = {
  verified: 'Verified',
  drawn: batchStatusLabel('drawn'),
  void: 'Void',
  aside: batchStatusLabel('aside'),
  pending: 'Pending',
  redraw: 'Redraw',
  live: 'Live',
  free: 'Free',
  pass: 'Event Pass',
  locked: 'List locked in',
  neutral: '',
}

/** A status or plan badge: a pill with a dot. The label defaults to the kind's (``Verified``,
 * ``Set aside``, …); pass children for a longer one, such as "Redraw · no-show". */
export function Badge({
  kind,
  size = 'default',
  children,
}: {
  kind: BadgeKind
  size?: 'default' | 'small'
  children?: ReactNode
}) {
  const classes = ['badge', `badge--${kind}`, size === 'small' && 'badge--small'].filter(Boolean)
  return (
    <span className={classes.join(' ')}>
      <span className="badge__dot" aria-hidden="true" />
      {children ?? LABELS[kind]}
    </span>
  )
}
