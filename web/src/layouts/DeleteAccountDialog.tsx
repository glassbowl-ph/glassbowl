import { type FormEvent, type RefObject, useState } from 'react'
import { useNavigate } from 'react-router'

import { deleteAccount, type EventSummary, listEvents } from '../api'
import { ACCOUNT_DELETED } from '../auth/accountDeleted'
import { setSignedInHint } from '../auth/signedInHint'
import { WarningIcon } from '../components/icons'
import { Skeleton } from '../components/PageStatus'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { TextField } from '../components/ui/TextField'
import { messageOf } from '../lib/errorMessages'
import { useLoaded } from '../lib/useLoaded'

/** Deleting the signed-in account, confirmed by typing its email address, with the events it owns
 * listed first. Afterwards the person is signed out and back on the home page, which says so.
 * Cancelled, focus goes to ``returnFocus`` (the account button), as the menu item that opened it is
 * gone. */
export function DeleteAccountDialog({ email, onClose, returnFocus }: {
  email: string
  onClose: () => void
  returnFocus: RefObject<HTMLElement | null>
}) {
  const navigate = useNavigate()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const matches = typed.trim().toLowerCase() === email.toLowerCase()

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!matches) return
    setBusy(true)
    setFailure(null)
    try {
      await deleteAccount(typed)
      // Signed out on home, which is public, so nobody is sent to sign in. Home sits outside the
      // signed-in pages (WithAccount), so going there drops the account with them; only the
      // public pages' hint needs clearing. Setting the account to null here instead could render
      // this page signed out before home's render landed (it waits on home's lazy route, #126),
      // and its RequireAccount would send the person to sign in.
      setSignedInHint(false)
      await navigate('/', { replace: true, state: ACCOUNT_DELETED })
    } catch (error) {
      setFailure(messageOf(error))
      setBusy(false)
    }
  }

  return (
    <Dialog title="Delete your account?" tone="danger" onClose={onClose} returnFocus={returnFocus}>
      <form className="dialog__form" onSubmit={submit}>
        <p>Your email address and sign-ins are deleted, and you lose access to every event you’re on.</p>
        <p className="small muted">
          Events you own stay only as public records anyone can check: their names and other private columns are
          deleted, and their operators lose access. The record shows this, without your email. You can’t undo it.
        </p>
        <OwnedEvents />
        {/* Focus starts here: Delete stays disabled until the address matches, so Enter can't delete. */}
        <TextField
          data-autofocus
          label={`Type ${email} to confirm`}
          type="email"
          autoComplete="off"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
        {failure && (
          <p role="alert" className="alert">
            {failure}
          </p>
        )}
        <div className="dialog__actions">
          <Button type="submit" variant="danger" aria-busy={busy || undefined} disabled={busy || !matches}>
            Delete my account
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** The events the account owns, which become closed public records, and a warning for each one
 * not fully drawn. While they load, placeholders; if they can't load, nothing, as deleting the
 * account doesn't depend on them. */
function OwnedEvents() {
  const { value: events, failed } = useLoaded(listEvents)
  if (failed) return null
  if (!events) {
    return (
      <div className="delete-account__events" aria-busy="true">
        <Skeleton width="60%" />
        <Skeleton width="40%" />
      </div>
    )
  }
  const owned = events.filter((event) => event.role === 'owner')
  if (owned.length === 0) return null
  const undrawn = owned.filter(isUndrawn)
  return (
    <div className="delete-account__events">
      <p className="small">{owned.length === 1 ? 'The event you own:' : 'The events you own:'}</p>
      <ul className="small">
        {owned.map((event) => (
          <li key={event.id}>{event.name}</li>
        ))}
      </ul>
      {undrawn.length > 0 && (
        <div className="callout callout--warning">
          <WarningIcon />
          <div className="callout--stack">
            {undrawn.map((event) => (
              <p key={event.id}>{event.name} isn’t fully drawn. After this, it never can be.</p>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/** Locked in but not finished: deleting its owner leaves its rounds undrawn for good. */
const isUndrawn = (event: EventSummary) => event.frozen_at !== null && !event.finished
