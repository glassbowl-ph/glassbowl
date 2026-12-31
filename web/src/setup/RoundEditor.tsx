import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react'

import { addRound, type RevealMode, type Round, type RoundFields, updateRound } from '../api'
import { Button } from '../components/ui/Button'
import { Toggle } from '../components/ui/controls'
import { SegmentedControl } from '../components/ui/SegmentedControl'
import { TextField } from '../components/ui/TextField'
import { fieldError, messageOf } from '../lib/errorMessages'

import { REVEAL_OPTIONS } from './reveal'
import { numberErrors } from './rounds'
import './setup.css'


/** Numbers stay text while typed, so a cleared box doesn't become 0. */
type Draft = Omit<RoundFields, 'winners' | 'batch_size' | 'alternates'> & {
  winners: string
  batch_size: string
  alternates: string
}

const draftOf = (round?: Round): Draft => ({
  prize: round?.prize ?? '',
  winners: String(round?.winners ?? 10),
  batch_size: String(round?.batch_size ?? 5),
  alternates: round ? String(round.alternates) : '',
  prior_winners: round?.prior_winners ?? 'EXCLUDE',
  live_view: round?.live_view ?? true,
  reveal_mode: round?.reveal_mode ?? 'batch',
})

/** What a step around the editor can ask of it: ``save`` checks and saves the round as Save round does, and says
 * whether it did (when not, the editor shows why). */
export type RoundEditorHandle = { save: () => Promise<boolean> }

/** One round's settings, as a card: adds a round, or changes ``initial``. With ``focusOnOpen``, the Prize field
 * takes focus as it opens (it was opened from a button that's now gone). */
export function RoundEditor({
  eventId,
  number,
  initial,
  canCancel = true,
  focusOnOpen = false,
  onSaved,
  onCancel,
  ref,
}: {
  eventId: string
  number: number
  initial?: Round
  canCancel?: boolean
  focusOnOpen?: boolean
  onSaved: (round: Round) => void
  onCancel: () => void
  ref?: Ref<RoundEditorHandle>
}) {
  const [draft, setDraft] = useState(() => draftOf(initial))
  const [failure, setFailure] = useState<unknown>(null)
  // Set by the first Save: from then on each field says what's wrong as it's typed.
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((was) => ({ ...was, [key]: value }))

  const problems = { prize: draft.prize.trim() ? undefined : 'Name the prize.', ...numberErrors(draft) }
  const own: Partial<typeof problems> = tried ? problems : {}
  // A save on its way, which Continue (outside the editor's fieldset) joins instead of adding the round twice.
  const pending = useRef<Promise<boolean> | null>(null)
  const save = (): Promise<boolean> => {
    pending.current ??= send().finally(() => {
      pending.current = null
    })
    return pending.current
  }
  const send = async (): Promise<boolean> => {
    setTried(true)
    if (Object.values(problems).some(Boolean)) return false
    const fields: RoundFields = {
      ...draft,
      prize: draft.prize.trim(),
      winners: Number(draft.winners),
      batch_size: Number(draft.batch_size),
      alternates: draft.alternates.trim() === '' ? null : Number(draft.alternates),
    }
    setBusy(true)
    setFailure(null)
    try {
      onSaved(initial ? await updateRound(eventId, number, fields) : await addRound(eventId, fields))
      return true
    } catch (error) {
      setFailure(error)
      setBusy(false)
      return false
    }
  }
  useImperativeHandle(ref, () => ({ save }))
  const card = useRef<HTMLFieldSetElement>(null)
  useEffect(() => {
    if (focusOnOpen) card.current?.querySelector('input')?.focus()
  }, [focusOnOpen])

  const errors = {
    prize: own.prize ?? fieldError(failure, 'prize'),
    winners: own.winners ?? fieldError(failure, 'winners'),
    batch_size: own.batch_size ?? fieldError(failure, 'batch_size'),
    alternates: own.alternates ?? fieldError(failure, 'alternates'),
  }
  const general = failure && !Object.values(errors).some(Boolean) ? messageOf(failure) : null
  const number_ = (key: 'winners' | 'batch_size' | 'alternates') => ({
    type: 'number',
    inputMode: 'numeric' as const,
    min: key === 'alternates' ? 0 : 1,
    value: draft[key],
    error: errors[key],
    onChange: (change: { target: { value: string } }) => set(key, change.target.value),
  })

  return (
    <fieldset
      ref={card}
      className="round-editor"
      disabled={busy}
      onKeyDown={(key) => {
        // Enter in a field saves this round, not the whole step (the form around it).
        if (key.key === 'Enter' && key.target instanceof HTMLInputElement) {
          key.preventDefault()
          void save()
        }
      }}
    >
      <legend className="heading-3 round-editor__title">Round {number}</legend>
      <div className="round-editor__numbers">
        <TextField
          label="Prize"
          value={draft.prize}
          maxLength={200}
          placeholder="e.g. Raffle prizes"
          error={errors.prize}
          onChange={(change) => set('prize', change.target.value)}
        />
        <TextField label="Winners" {...number_('winners')} />
        <TextField label="Per batch" {...number_('batch_size')} />
        <TextField
          label="Reserves per batch"
          placeholder={draft.batch_size}
          helper="Next in line if a winner isn’t there. Leave empty for as many as per batch."
          {...number_('alternates')}
        />
      </div>
      <div className="round-editor__choices">
        {/* Round 1 has no earlier winners to leave out. */}
        {number > 1 && (
        <div className="choice">
          <span className="choice__label">Earlier winners</span>
          <Toggle
            checked={draft.prior_winners === 'EXCLUDE'}
            onChange={(change) => set('prior_winners', change.target.checked ? 'EXCLUDE' : 'INCLUDE')}
          >
            Leave out winners of earlier rounds
          </Toggle>
          <p className="field__helper">On by default. Turn off if one person may win twice.</p>
        </div>
        )}
        <div className="choice">
          <span className="choice__label">Reveal on the projector</span>
          <SegmentedControl<RevealMode>
            label="Reveal on the projector"
            options={REVEAL_OPTIONS}
            value={draft.reveal_mode}
            onChange={(mode) => set('reveal_mode', mode)}
          />
          <p className="field__helper">The default for this round. You can still change it per batch on the night.</p>
        </div>
        <div className="choice">
          <span className="choice__label">Live view</span>
          <Toggle checked={draft.live_view} onChange={(change) => set('live_view', change.target.checked)}>
            Publish each batch as it’s drawn
          </Toggle>
          <p className="field__helper">Turn off to hold this round’s results until all its winners are drawn.</p>
        </div>
      </div>
      {general && (
        <p role="alert" className="alert">
          {general}
        </p>
      )}
      <div className="round-editor__actions">
        <Button size="small" aria-busy={busy || undefined} onClick={() => void save()}>
          Save round
        </Button>
        {canCancel && (
          <Button variant="ghost" size="small" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </fieldset>
  )
}
