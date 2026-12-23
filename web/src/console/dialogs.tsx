import { type FormEvent, useState } from 'react'

import { type Batch, type RevealMode, type RoundState, redrawWinner, voidBatch } from '../api'
import { CheckIcon, LockIcon, RedrawIcon, VoidIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { Callout } from '../components/ui/controls'
import { Dialog } from '../components/ui/Dialog'
import { SelectField, TextField } from '../components/ui/TextField'
import { fieldError, messageOf } from '../lib/errorMessages'
import { confirmOf } from '../presenter/nextAction'

import { counting, ordinal } from './progress'

type Props = {
  eventId: string
  batch: Batch
  onDone: (state: RoundState) => void
  onClose: () => void
}

/** The reason both dialogs ask for and the form around it: a reason is required (it goes on the
 * public record), and ``send`` gets it trimmed. */
function useReasonForm(send: (reason: string) => Promise<RoundState>, onDone: (state: RoundState) => void) {
  const [reason, setReason] = useState('')
  const [missing, setMissing] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (!reason.trim()) {
      setMissing(true)
      return
    }
    setBusy(true)
    setFailure(null)
    try {
      onDone(await send(reason.trim()))
    } catch (error) {
      setFailure(error)
      setBusy(false)
    }
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (!busy) void submit()
  }
  const reasonError = missing && !reason.trim() ? 'Say why, for the public record.' : fieldError(failure, 'reason')
  /** A failure that isn't about the reason, for the alert above the buttons. */
  const otherFailure = failure && !reasonError ? messageOf(failure) : null
  return { reason, setReason, reasonError, otherFailure, busy, onSubmit }
}

function FailureAlert({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="alert">
      {message}
    </p>
  ) : null
}

/** Screen 4.4: replace one winner of the latest batch with the next in the locked-in order. */
export function RedrawDialog({ eventId, batch, onDone, onClose }: Props) {
  const [entryId, setEntryId] = useState(batch.winners[0]?.id ?? '')
  const form = useReasonForm((reason) => redrawWinner(eventId, batch.round, batch.batch, entryId, reason), onDone)

  return (
    <Dialog title="Redraw a winner" icon={<RedrawIcon size={24} />} onClose={onClose}>
      <form className="dialog__form" noValidate onSubmit={form.onSubmit}>
        <SelectField
          label="Winner who can’t take the prize"
          value={entryId}
          options={batch.winners.map((winner) => ({
            value: winner.id,
            label: winner.label && winner.label !== winner.id ? `${winner.id} · ${winner.label}` : winner.id,
          }))}
          onChange={(change) => setEntryId(change.target.value)}
        />
        <TextField
          label="Reason (required)"
          value={form.reason}
          maxLength={200}
          placeholder="e.g. Not here when called"
          helper="Shown on the public record next to the redraw."
          error={form.reasonError}
          onChange={(change) => form.setReason(change.target.value)}
        />
        <Callout>
          The next in the locked-in order wins. Nobody picks the replacement, and {entryId} can’t win again this
          round.
        </Callout>
        <FailureAlert message={form.otherFailure} />
        <div className="dialog__actions">
          <Button type="submit" aria-busy={form.busy || undefined} disabled={form.busy}>
            <RedrawIcon />
            Redraw {entryId}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Screen 4.5: void the latest batch (the owner or an operator). It stays in the record, marked void. */
export function VoidDialog({ eventId, batch, voids, onDone, onClose }: Props & { voids: number }) {
  const form = useReasonForm((reason) => voidBatch(eventId, batch.round, batch.batch, reason), onDone)

  return (
    <Dialog title={`Void batch ${batch.batch}?`} icon={<VoidIcon size={24} />} tone="danger" onClose={onClose}>
      <form className="dialog__form" noValidate onSubmit={form.onSubmit}>
        <p>Use it when a batch can’t stand, for example the wrong round was drawn.</p>
        <TextField
          label="Reason (required)"
          value={form.reason}
          maxLength={200}
          placeholder="e.g. Drawn for the wrong prize table"
          helper="Shown on the public record."
          error={form.reasonError}
          onChange={(change) => form.setReason(change.target.value)}
        />
        <div className="callout callout--stack">
          <p>
            Batch {batch.batch} and its winners stay in the record, marked void. To draw again, a new batch is locked
            in to a new random number.
          </p>
          <p className="callout__strong">
            Voids are counted publicly. This would be the {ordinal(voids + 1)} in this event.
          </p>
        </div>
        <FailureAlert message={form.otherFailure} />
        <div className="dialog__actions">
          <Button type="submit" variant="danger" aria-busy={form.busy || undefined} disabled={form.busy}>
            <VoidIcon size={20} />
            Void batch {batch.batch}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Before a batch is locked in: what pressing Draw now does, as the presenter's confirm card says
 * it (how many winners and how they're shown, who can win, then the countdown). */
export function DrawDialog({ round, mode, entries, onDraw, onClose }: {
  round: RoundState
  mode: RevealMode
  /** The size of the locked-in list. */
  entries: number
  onDraw: () => void
  onClose: () => void
}) {
  const batch = counting(round).length + 1
  const confirm = confirmOf({ kind: batch === 1 ? 'start' : 'draw', round, batch }, mode, entries)
  return (
    <Dialog title={confirm.title} icon={<LockIcon size={24} />} onClose={onClose}>
      <div className="dialog__form">
        <ul className="draw-confirm">
          {confirm.lines.map((line) => (
            <li key={line}>
              <CheckIcon />
              {line}
            </li>
          ))}
        </ul>
        <div className="dialog__actions">
          <Button onClick={onDraw}>
            <LockIcon size={20} />
            {confirm.button}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Not yet
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
