import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

import type { EventSummary } from '../api'
import { TickIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { shortHash } from '../components/ui/shortHash'
import { formatDayTime } from '../lib/dates'

import { justLocked } from './lockedState'

/** On the event page, right after its list was locked in: says so, with focus (the lock step and its button are
 * gone), until dismissed. Read once from the navigation state, then cleared from the history entry, so a reload or
 * Back never shows it again. */
export function LockedNote({ event }: { event: EventSummary }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [shown, setShown] = useState(() => justLocked(location.state))
  const note = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!justLocked(location.state)) return
    const { pathname, search, hash } = location
    void navigate({ pathname, search, hash }, { replace: true, state: null })
  }, [location, navigate])

  useEffect(() => {
    if (shown) note.current?.focus()
  }, [shown])

  if (!shown || !event.frozen_at || !event.pool_root) return null
  return (
    <div ref={note} className="callout callout--success locked-note" role="status" tabIndex={-1}>
      <TickIcon />
      <p>
        List locked in at {formatDayTime(event.frozen_at, event.time_zone)}. Its fingerprint{' '}
        <code>{shortHash(event.pool_root)}</code> is now public.
      </p>
      <Button variant="ghost" size="small" onClick={() => setShown(false)}>
        Dismiss
      </Button>
    </div>
  )
}
