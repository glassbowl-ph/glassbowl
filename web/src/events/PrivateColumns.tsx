import { useEffect, useRef, useState } from 'react'

import { deletePrivateColumns, type EventSummary } from '../api'
import { LockIcon, TickIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { counted } from '../lib/counts'
import { messageOf } from '../lib/errorMessages'

import { retentionNote } from './retention'

/** What happens to the list's private columns, or what happened to them; the owner can delete
 * them now, to honour an entrant's request to be erased, say, and operators are told only the owner
 * can. Not offered without a list. */
export function PrivateColumns({ event, entries, onDeleted }: {
  event: EventSummary
  /** How many entries the list has. */
  entries: number
  /** Called with how many entries lost their private columns. */
  onDeleted: (entries: number) => void
}) {
  const [confirming, setConfirming] = useState(false)
  const deletable = !event.private_deleted_at && entries > 0
  const canDelete = deletable && event.role === 'owner'
  return (
    <section className="private-columns surface-card" aria-labelledby="private-columns-heading">
      <span className="private-columns__mark" aria-hidden="true">
        <LockIcon />
      </span>
      <div className="private-columns__body">
        <h3 id="private-columns-heading" className="heading-3">
          Names and private columns
        </h3>
        <p className="muted">{retentionNote(event)}</p>
        {canDelete && (
          <div>
            {/* Destructive, so outlined in red; only its confirmation is filled. */}
            <Button variant="danger-outline" onClick={() => setConfirming(true)}>
              Delete private data now
            </Button>
          </div>
        )}
        {deletable && event.role === 'operator' && <p className="small muted">Only the owner can delete these early.</p>}
      </div>
      {confirming && (
        <DeleteDialog
          eventId={event.id}
          entries={entries}
          onClose={() => setConfirming(false)}
          onDeleted={(deleted) => {
            setConfirming(false)
            onDeleted(deleted)
          }}
        />
      )}
    </section>
  )
}

function DeleteDialog({ eventId, entries, onClose, onDeleted }: {
  eventId: string
  entries: number
  onClose: () => void
  onDeleted: (entries: number) => void
}) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  async function remove() {
    setBusy(true)
    setFailure(null)
    try {
      const deleted = await deletePrivateColumns(eventId)
      onDeleted(deleted.entries)
    } catch (error) {
      setFailure(messageOf(error))
      setBusy(false)
    }
  }

  return (
    <Dialog title="Delete the private data now?" tone="danger" onClose={onClose}>
      <div className="dialog__form">
        <p>
          Names and every other private column of the list are deleted for good, for all{' '}
          {counted(entries, 'entry', 'entries')}. Entries then show only their IDs, here, in the console and on the projector.
        </p>
        <p className="small muted">
          The public record stays as it is, IDs and fingerprints included, so every draw can still be checked. It shows
          the date and that the owner deleted the private data, but not what it held.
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
          {/* Focus starts here, so a second Enter from the page never deletes anything. */}
          <Button variant="ghost" onClick={onClose} data-autofocus>
            Cancel
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

/** Says the private columns were deleted, once the dialog that did it is gone. With ``focus`` it
 * takes focus, as the button that opened the dialog goes too, then calls ``onFocused`` so it doesn't
 * again when the tab is reopened. */
export function PrivateDeletedNote({ entries, focus, onFocused }: { entries: number; focus: boolean; onFocused: () => void }) {
  const note = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (!focus) return
    note.current?.focus()
    onFocused()
  }, [focus, onFocused])
  return (
    <p ref={note} className="callout callout--success" role="status" tabIndex={-1}>
      <TickIcon />
      <span>
        Names and private columns deleted for {counted(entries, 'entry', 'entries')}. IDs and fingerprints are unchanged, so
        every draw still checks.
      </span>
    </p>
  )
}
