import type { ReactNode, RefObject } from 'react'

import { TickIcon } from '../icons'
import type { ReceiptPrint } from './useReceiptPrint'
import './Receipt.css'

/**
 * A slip of paper with a torn foot: a head line (two ends), the body, and an optional foot under
 * a dashed rule. For a check, or what something costs. A figure named by ``label``.
 */
export function Receipt({
  label,
  head,
  children,
  foot,
  print = 'still',
  compact = false,
  ref,
  className,
}: {
  label: string
  head: readonly [ReactNode, ReactNode]
  children: ReactNode
  foot?: ReactNode
  print?: ReceiptPrint
  /** Smaller, for a receipt inside an illustration (how it works' stage). */
  compact?: boolean
  ref?: RefObject<HTMLElement | null>
  className?: string
}) {
  const classes = ['receipt', `receipt--${print}`, compact && 'receipt--compact', className].filter(Boolean).join(' ')
  return (
    <figure ref={ref} className={classes} aria-label={label}>
      <div className="receipt__head">
        <span>{head[0]}</span>
        <span>{head[1]}</span>
      </div>
      {children}
      {foot && <div className="receipt__foot receipt__print">{foot}</div>}
    </figure>
  )
}

/** Lines that passed, each with a tick: what a check found. */
export function ReceiptChecks({ lines }: { lines: readonly string[] }) {
  return (
    <ol className="receipt__checks">
      {lines.map((line) => (
        <li key={line} className="receipt__print">
          <span className="receipt__tick">
            <TickIcon size={16} />
          </span>
          <span className="receipt__line">{line}</span>
        </li>
      ))}
    </ol>
  )
}

/** Items and their amounts. */
export function ReceiptRows({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <dl className="receipt__rows">
      {rows.map(([item, amount]) => (
        <div key={item}>
          <dt>{item}</dt>
          <dd>{amount}</dd>
        </div>
      ))}
    </dl>
  )
}
