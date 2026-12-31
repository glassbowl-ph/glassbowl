import { type FormEvent, useId, useState } from 'react'

import { type Batch, type RevealMode, type RoundState, redrawWinner, voidBatch } from '../api'
import { CheckIcon, LockIcon, RedrawIcon, VoidIcon, WarningIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { Callout } from '../components/ui/controls'
import { Dialog } from '../components/ui/Dialog'
import { SelectField, TextField } from '../components/ui/TextField'
import { nameOf } from '../components/ui/winner'
import { ordinalNumber } from '../lib/counts'
import { fieldError, messageOf } from '../lib/errorMessages'
import { confirmOf, drawActionOf } from '../presenter/nextAction'

import { showUnlessGone } from './access'
import { ordinalWord } from './progress'

type Props = {
  eventId: string
  batch: Batch
  onDone: (state: RoundState) => void
  onClose: () => void
  /** The account can't open the event any more (removed, or the event closed). */
  onGone: () => void
}

/** The reasons a dialog offers, before "Other". */
const REDRAW_REASONS = ['Not there when called', 'Not eligible', 'Asked to withdraw'] as const
const VOID_REASONS = ['Drawn for the wrong prize', 'Wrong round settings'] as const
const OTHER = 'other'
/** The longest reason the server takes. */
const REASON_MAX = 200

/** The reason both dialogs ask for and the form around it: a preset or Other, with details (needed
 * for Other). It goes on the public record, so it's required; ``send`` gets it as "Preset: details".
 * A failure goes to ``onFailed`` with ``show``, which puts it up: a refusal (403 or 404) first
 * checks whether the account lost the event, and shows nothing if it did. */
function useReasonForm(
  send: (reason: string) => Promise<RoundState>,
  onDone: (state: RoundState) => void,
  onFailed: (error: unknown, show: () => void) => void,
) {
  const [preset, setPreset] = useState('')
  const [details, setDetails] = useState('')
  const [tried, setTried] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  const other = preset === OTHER
  const said = details.trim()
  const reason = other ? said : said ? `${preset}: ${said}` : preset
  const presetError = tried && !preset ? 'Pick a reason. It goes on the public record.' : undefined
  const detailsError =
    (tried && other && !said ? 'Say why, in a few words. It goes on the public record.' : undefined) ?? fieldError(failure, 'reason')
  /** A failure that isn't about the reason, for the alert above the buttons. */
  const otherFailure = failure && !detailsError ? messageOf(failure) : null

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    if (!preset || (other && !said)) {
      setTried(true)
      const field = !preset ? 'input[type="radio"]' : 'input[type="text"], input:not([type])'
      event.currentTarget.querySelector<HTMLInputElement>(field)?.focus()
      return
    }
    setBusy(true)
    setFailure(null)
    send(reason).then(onDone, (error: unknown) => {
      onFailed(error, () => {
        setFailure(error)
        setBusy(false)
      })
    })
  }
  const field = { preset, setPreset, details, setDetails, presetError, detailsError }
  return { field, otherFailure, busy, onSubmit }
}

type ReasonField = ReturnType<typeof useReasonForm>['field']

/** The reason, as presets (radios) plus Other, with a details field: optional after a preset, the
 * reason itself after Other. */
function ReasonPresets({ presets, field, placeholder }: { presets: readonly string[]; field: ReasonField; placeholder?: string }) {
  const name = useId()
  const errorId = `${name}-error`
  const other = field.preset === OTHER
  const room = other || !field.preset ? REASON_MAX : REASON_MAX - field.preset.length - 2
  return (
    <fieldset className="reason" aria-describedby={field.presetError ? errorId : undefined}>
      <legend className="reason__legend">Reason (required)</legend>
      <div className="reason__presets">
        {[...presets, OTHER].map((value) => (
          <label key={value} className="reason__preset">
            <input
              type="radio"
              name={name}
              value={value}
              checked={field.preset === value}
              onChange={() => field.setPreset(value)}
            />
            {value === OTHER ? 'Other' : value}
          </label>
        ))}
      </div>
      {field.presetError && (
        <p id={errorId} className="field__error" role="alert">
          {field.presetError}
        </p>
      )}
      <TextField
        label={other ? 'Reason, in a few words (required)' : 'Details (optional)'}
        value={field.details}
        maxLength={room}
        placeholder={placeholder}
        helper="Don’t name anyone: the reason is public."
        error={field.detailsError}
        onChange={(change) => field.setDetails(change.target.value)}
      />
    </fieldset>
  )
}

function FailureAlert({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="alert">
      {message}
    </p>
  ) : null
}

/** Screen 4.4: replace one winner of the latest batch with the next in the locked-in order, the
 * one whose Redraw was pressed first. */
export function RedrawDialog({ eventId, batch, entryId: initial, onDone, onClose, onGone }: Props & { entryId: string }) {
  const [entryId, setEntryId] = useState(initial || (batch.winners[0]?.id ?? ''))
  const form = useReasonForm(
    (reason) => redrawWinner(eventId, batch.round, batch.batch, entryId, reason),
    onDone,
    (error, show) => showUnlessGone(error, eventId, onGone, show),
  )

  return (
    <Dialog title="Redraw a winner" icon={<RedrawIcon size={24} />} onClose={onClose}>
      <form className="dialog__form" noValidate onSubmit={form.onSubmit}>
        <SelectField
          label="Winner who can’t take the prize"
          value={entryId}
          options={batch.winners.map((winner, i) => ({
            value: winner.id,
            label: `${ordinalNumber(i + 1)} · ${nameOf(winner) ? `${nameOf(winner)} (${winner.id})` : winner.id}`,
          }))}
          onChange={(change) => setEntryId(change.target.value)}
        />
        <ReasonPresets presets={REDRAW_REASONS} field={form.field} placeholder="e.g. Called three times over 5 minutes" />
        <Callout>
          This goes on the public record: {entryId} replaced by the next reserve in the locked-in order, your reason and
          the time. Nobody picks the replacement, and {entryId} stays listed, struck through, and can’t win again this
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

/** Screen 4.5: void the latest batch (the owner or an operator). It stays on the public record,
 * set aside. */
export function VoidDialog({ eventId, batch, voids, onDone, onClose, onGone }: Props & { voids: number }) {
  const form = useReasonForm(
    (reason) => voidBatch(eventId, batch.round, batch.batch, reason),
    onDone,
    (error, show) => showUnlessGone(error, eventId, onGone, show),
  )
  const n = batch.batch

  return (
    <Dialog title={`Void batch ${n}? It will be set aside`} icon={<VoidIcon size={24} />} tone="danger" onClose={onClose}>
      <form className="dialog__form" noValidate onSubmit={form.onSubmit}>
        <p>
          {batch.status === 'REVEALED'
            ? `It stays on the public record with its winners, marked Set aside, and they don’t win. Then you lock batch ${n} in again to a new public random number, so its winners will be different.`
            : `Nothing is revealed yet. It stays on the public record, marked Set aside. Then you lock batch ${n} in again to a new public random number.`}
        </p>
        <ReasonPresets presets={VOID_REASONS} field={form.field} />
        <div className="callout callout--stack">
          <p className="callout__strong">
            Voids are counted publicly, with the reason. This would be the {ordinalWord(voids + 1)} in this event.
          </p>
          <p>Use it when a batch can’t stand; for one person who can’t take a prize, redraw instead.</p>
        </div>
        <FailureAlert message={form.otherFailure} />
        <div className="dialog__actions">
          <Button type="submit" variant="danger" aria-busy={form.busy || undefined} disabled={form.busy}>
            <VoidIcon size={20} />
            Void batch {n}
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
  const confirm = confirmOf(drawActionOf(round), mode, entries)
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
        {confirm.blocked && (
          <p className="callout callout--warning" role="status">
            <WarningIcon />
            <span>{confirm.blocked}</span>
          </p>
        )}
        <div className="dialog__actions">
          <Button onClick={onDraw} disabled={confirm.blocked !== null}>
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
