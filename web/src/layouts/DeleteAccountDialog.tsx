import { type FormEvent, useState } from 'react'
import { useNavigate } from 'react-router'

import { deleteAccount } from '../api'
import { setSignedInHint } from '../auth/signedInHint'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { TextField } from '../components/ui/TextField'
import { messageOf } from '../lib/errorMessages'

/** Deleting the signed-in account, confirmed by typing its email address. Afterwards the person
 * is signed out and back on the home page. */
export function DeleteAccountDialog({ email, onClose }: { email: string; onClose: () => void }) {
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
      await navigate('/', { replace: true })
    } catch (error) {
      setFailure(messageOf(error))
      setBusy(false)
    }
  }

  return (
    <Dialog title="Delete your account?" tone="danger" onClose={onClose}>
      <form className="dialog__form" onSubmit={submit}>
        <p>Your email address and sign-ins are deleted, and you lose access to every event you’re on.</p>
        <p className="small muted">
          Events you own stay only as public records anyone can check: their names and other private columns are
          deleted, and their operators lose access. The record shows this, without your email. You can’t undo it.
        </p>
        <TextField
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
