import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { isAccountDeleted } from '../../auth/accountDeleted'
import { TickIcon } from '../icons'
import { Button } from '../ui/Button'
import './AccountDeletedNote.css'

/** On home, right after the account was deleted: says so, with focus, until dismissed. The
 * navigation state that asks for it is read once and then cleared from the history entry, so a
 * reload or Back never shows it again. */
export function AccountDeletedNote() {
  const location = useLocation()
  const navigate = useNavigate()
  const [shown, setShown] = useState(() => isAccountDeleted(location.state))
  const note = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!isAccountDeleted(location.state)) return
    const { pathname, search, hash } = location
    void navigate({ pathname, search, hash }, { replace: true, state: null })
  }, [location, navigate])

  useEffect(() => {
    if (shown) note.current?.focus()
  }, [shown])

  if (!shown) return null
  return (
    <div className="public-inner account-deleted">
      <div ref={note} className="callout account-deleted__note" role="status" tabIndex={-1}>
        <TickIcon />
        <p>Your account is deleted. Your events’ public records stay checkable.</p>
        <Button variant="ghost" size="small" onClick={() => setShown(false)}>
          Dismiss
        </Button>
      </div>
    </div>
  )
}
