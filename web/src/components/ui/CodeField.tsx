import { type ClipboardEvent, type KeyboardEvent, useEffect, useId, useRef } from 'react'

import { CODE_LENGTH, codeDigits } from './code'

type CodeFieldProps = {
  label: string
  /** One character per box, ``''`` for an empty one. */
  value: readonly string[]
  onChange: (value: string[]) => void
  /** Called with the code when a paste or autofill brings the whole code, or the last empty box
   * is filled: the moments to submit without waiting for a click. Editing a full code doesn't.
   * Emptying ``value`` (a refused code) moves the focus back to the first box. */
  onComplete?: (code: string) => void
  /** Shown under the boxes and announced; marks every box invalid. */
  error?: string
  disabled?: boolean
  autoFocus?: boolean
}

/** A one-time code in single-digit boxes. Typing moves to the next box and Backspace to the one
 * before; a paste, or the browser's one-time-code autofill, fills the boxes from where it lands. */
export function CodeField({ label, value, onChange, onComplete, error, disabled, autoFocus }: CodeFieldProps) {
  const id = useId()
  const boxes = useRef<(HTMLInputElement | null)[]>([])

  const focus = (index: number) => boxes.current[Math.max(0, Math.min(CODE_LENGTH - 1, index))]?.focus()

  const empty = value.every((digit) => digit === '')
  const wasEmpty = useRef(empty)
  useEffect(() => {
    if (empty && !wasEmpty.current && !disabled) focus(0)
    wasEmpty.current = empty
  })

  const fill = (from: number, digits: string) => {
    const next = [...value]
    for (const [offset, digit] of [...digits].entries()) {
      if (from + offset < CODE_LENGTH) next[from + offset] = digit
    }
    onChange(next)
    focus(from + digits.length)
    const wasComplete = value.every((digit) => digit !== '')
    if (next.every((digit) => digit !== '') && (!wasComplete || digits.length === CODE_LENGTH)) {
      onComplete?.(next.join(''))
    }
  }

  const change = (index: number, text: string) => {
    const digits = codeDigits(text)
    if (digits.length > 1) {
      // Autofill (or a paste the browser didn't report as one) puts the whole code in one box.
      fill(digits.length === CODE_LENGTH ? 0 : index, digits)
    } else if (digits.length === 1) {
      fill(index, digits)
    } else if (text === '') {
      onChange(value.map((digit, i) => (i === index ? '' : digit)))
    }
  }

  const paste = (index: number, event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault()
    const digits = codeDigits(event.clipboardData.getData('text'))
    if (digits) fill(digits.length === CODE_LENGTH ? 0 : index, digits)
  }

  const keyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace' && value[index] === '' && index > 0) {
      event.preventDefault()
      onChange(value.map((digit, i) => (i === index - 1 ? '' : digit)))
      focus(index - 1)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      focus(index - 1)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      focus(index + 1)
    }
  }

  return (
    <div className="field code-field">
      <span id={`${id}-label`} className="code-field__label">
        {label}
      </span>
      <div
        role="group"
        aria-labelledby={`${id}-label`}
        aria-describedby={error ? `${id}-error` : undefined}
        className="code-field__boxes"
      >
        {value.map((digit, index) => (
          <input
            key={index} // the boxes never reorder
            ref={(box) => {
              boxes.current[index] = box
            }}
            className="code-field__box"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete={index === 0 ? 'one-time-code' : 'off'}
            aria-label={`Digit ${index + 1} of ${CODE_LENGTH}`}
            aria-invalid={error ? true : undefined}
            autoFocus={autoFocus && index === 0}
            disabled={disabled}
            value={digit}
            onChange={(event) => change(index, event.target.value)}
            onPaste={(event) => paste(index, event)}
            onKeyDown={(event) => keyDown(index, event)}
            onFocus={(event) => event.target.select()}
          />
        ))}
      </div>
      {error && (
        <p id={`${id}-error`} className="field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
