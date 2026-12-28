import type { ElementType, ReactNode } from 'react'

export type StubPlacement = 'start' | 'end' | 'foot'

/** A card shaped as a ticket: the body, a dashed perforation with a notch at each end, and a
 * tear-off stub. The notches are cut in ``--ticket-notch`` (the page background by default; set it
 * to ``var(--band)`` on a band). Set ``decorativeStub`` when the stub only repeats what the body
 * says, so screen readers skip it. */
export function TicketStub({
  children,
  stub,
  stubAt = 'end',
  tone = 'plain',
  as: Tag = 'div',
  decorativeStub = false,
  className,
}: {
  children: ReactNode
  stub: ReactNode
  stubAt?: StubPlacement
  tone?: 'plain' | 'primary'
  as?: ElementType
  decorativeStub?: boolean
  className?: string
}) {
  const classes = ['ticket', `ticket--stub-${stubAt}`, `ticket--${tone}`, className].filter(Boolean)
  const stubPart = (
    <div className="ticket__stub" aria-hidden={decorativeStub || undefined}>
      {stub}
    </div>
  )
  return (
    <Tag className={classes.join(' ')}>
      {stubAt === 'start' && stubPart}
      <div className="ticket__body">{children}</div>
      {stubAt !== 'start' && stubPart}
    </Tag>
  )
}
