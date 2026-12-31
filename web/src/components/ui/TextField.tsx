import {
  type InputHTMLAttributes,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useId,
} from 'react'

import { formatCount } from '../../lib/counts'
import { ChevronDownIcon, SearchIcon } from '../icons'

import { pastedLines } from './pasted'

type FieldText = {
  label: string
  /** Shown under the field in red, and announced; marks the field invalid. */
  error?: string
  helper?: string
}

function Messages({ id, error, helper }: { id: string; error?: string; helper?: string }) {
  // The error sits right under the field, above any helper, so side-by-side fields line up.
  return (
    <>
      {error && (
        <p id={`${id}-error`} className="field__error" role="alert">
          {error}
        </p>
      )}
      {helper && (
        <p id={`${id}-helper`} className="field__helper">
          {helper}
        </p>
      )}
    </>
  )
}

function describedBy(id: string, { error, helper }: FieldText, own?: string): string | undefined {
  return [own, helper && `${id}-helper`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
}

/** A labelled text input with optional helper text and error. */
export function TextField({
  label,
  error,
  helper,
  id: givenId,
  'aria-describedby': own,
  ...input
}: FieldText & InputHTMLAttributes<HTMLInputElement>) {
  const generated = useId()
  const id = givenId ?? generated
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        {...input}
        id={id}
        aria-invalid={error ? true : input['aria-invalid']}
        aria-describedby={describedBy(id, { label, error, helper }, own)}
      />
      <Messages id={id} error={error} helper={helper} />
    </div>
  )
}

/** The paste box for an entry list: one entry per line, up to ``maxLines`` (the plan's limit). It counts the
 * lines as you type and says when there are too many. */
export function PasteBox({
  label,
  helper,
  error,
  value,
  maxLines,
  id: givenId,
  'aria-describedby': own,
  ...textarea
}: FieldText & {
  value: string
  maxLines: number
} & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value'>) {
  const generated = useId()
  const id = givenId ?? generated
  const count = pastedLines(value).length
  const tooMany = count > maxLines
  // Fixed text: the count is in the helper, so the alert isn't re-announced on every keystroke.
  const most = formatCount(maxLines)
  const shownError = error ?? (tooMany ? `More than ${most} lines: paste up to ${most}, or upload a file.` : undefined)
  const counter = `${formatCount(count)} / ${most} lines`
  const shownHelper = helper ? `${counter} · ${helper}` : counter
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <textarea
        rows={4}
        {...textarea}
        id={id}
        value={value}
        aria-invalid={shownError ? true : textarea['aria-invalid']}
        aria-describedby={describedBy(id, { label, error: shownError, helper: shownHelper }, own)}
      />
      <Messages id={id} error={shownError} helper={shownHelper} />
    </div>
  )
}

type Option = { value: string; label: string }

/** A labelled native select, with the design's chevron. */
export function SelectField({
  label,
  error,
  helper,
  options,
  id: givenId,
  'aria-describedby': own,
  ...select
}: FieldText & { options: readonly Option[] } & SelectHTMLAttributes<HTMLSelectElement>) {
  const generated = useId()
  const id = givenId ?? generated
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="field__select">
        <select
          {...select}
          id={id}
          aria-invalid={error ? true : select['aria-invalid']}
          aria-describedby={describedBy(id, { label, error, helper }, own)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDownIcon />
      </div>
      <Messages id={id} error={error} helper={helper} />
    </div>
  )
}

/** A labelled search box with the magnifier inside. ``hideLabel`` keeps the label for screen
 * readers only, where the placeholder says enough on screen. */
export function SearchField({
  label,
  hideLabel = false,
  id: givenId,
  ...input
}: { label: string; hideLabel?: boolean } & InputHTMLAttributes<HTMLInputElement>) {
  const generated = useId()
  const id = givenId ?? generated
  return (
    <div className="field">
      <label htmlFor={id} className={hideLabel ? 'visually-hidden' : undefined}>
        {label}
      </label>
      <div className="field__search">
        <SearchIcon />
        <input type="search" {...input} id={id} />
      </div>
    </div>
  )
}
