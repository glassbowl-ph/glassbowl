import { useState } from 'react'

import { deletePrivateColumns, type EventSummary } from '../api'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { messageOf } from '../lib/errorMessages'

import { retentionNote } from './retention'

/** What happens to the list's private columns, or what happened to them; the owner can delete
 * them now, to honour an entrant's request to be erased, say. Not offered without a list. */
export function PrivateColumns({ event, entries, onDeleted }: {
  event: EventSummary
  /** How many entries the list has. */
  entries: number
  onDeleted: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  const canDelete = event.role === 'owner' && !event.private_deleted_at && entries > 0
  return (
    <div className="private-columns">
      <p className="muted">{retentionNote(event)}</p>
      {canDelete && (
        <div>
          <Button variant="secondary" onClick={() => setConfirming(true)}>
            Delete private data now
          </Button>
        </div>
      )}
      {confirming && (
        <DeleteDialog
          eventId={event.id}
          onClose={() => setConfirming(false)}
          onDeleted={() => {
            setConfirming(false)
            onDeleted()
          }}
        />
      )}
    </div>
  )
}

function DeleteDialog({ eventId, onClose, onDeleted }: { eventId: string; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  async function remove() {
    setBusy(true)
    setFailure(null)
    try {
      await deletePrivateColumns(eventId)
      onDeleted()
    } catch (error) {
      setFailure(messageOf(error))
      setBusy(false)
    }
  }

  return (
    <Dialog title="Delete the private data now?" tone="danger" onClose={onClose}>
      <div className="dialog__form">
        <p>
          Names and every other private column of the list are deleted for good. Entries then show only their IDs, here,
          in the console and on the projector.
        </p>
        <p className="small muted">
          The public record stays as it is, IDs and fingerprints included, so every draw can still be checked. It notes
          that the owner deleted the private data, but not what it held.
        </p>
        {failure && (
          <p role="alert" className="alert">
            {failure}
          </p>
        )}
        <div className="dialog__actions">
          <Button variant="danger" aria-busy={busy || undefined} disabled={busy} onClick={remove}>
            Delete private data
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
