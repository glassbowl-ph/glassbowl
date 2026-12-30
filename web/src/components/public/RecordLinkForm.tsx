import { type FormEvent, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { auditPath } from '../../paths'
import { Button } from '../ui/Button'
import { type InvalidRecordLink, RECORD_LINK_MESSAGES, recordIdFrom } from './recordLink'
import './RecordLinkForm.css'

/** A field for a pasted public record link, opening the record it names. It only reads the link:
 * an ID with no event behind it lands on the record's own "no record here" state. Labelled the same
 * wherever it appears (Check a draw, a record that isn't there). */
export function RecordLinkForm({
  onOpen,
}: {
  /** Where a valid link goes; the record's own page by default. */
  onOpen?: (eventId: string) => void
}) {
  const navigate = useNavigate()
  const open = onOpen ?? ((eventId: string) => navigate(auditPath(eventId)))
  const [problem, setProblem] = useState<InvalidRecordLink | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const link = recordIdFrom(field.current?.value ?? '', window.location.host)
    if (link.kind === 'id') {
      setProblem(null)
      open(link.id)
      return
    }
    setProblem(link.kind)
    field.current?.focus()
  }

  return (
    <form className="record-link field" noValidate onSubmit={submit}>
      <label htmlFor={id}>Public record link</label>
      <p id={`${id}-hint`} className="field__helper">
        Scan the QR code on the projector, or ask the organiser for the link. It looks like{' '}
        <span className="mono">glassbowl.app/v/</span> followed by a long ID.
      </p>
      <div className="record-link__row">
        <input
          ref={field}
          id={id}
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="https://glassbowl.app/v/…"
          aria-invalid={problem !== null}
          aria-describedby={problem ? `${id}-hint ${id}-error` : `${id}-hint`}
          onChange={() => setProblem(null)}
        />
        <Button type="submit">Open the record</Button>
      </div>
      {problem && (
        <p id={`${id}-error`} className="field__error record-link__error" role="alert">
          {RECORD_LINK_MESSAGES[problem]}
        </p>
      )}
    </form>
  )
}
