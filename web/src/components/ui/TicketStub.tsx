import type { ElementType, ReactNode } from 'react'

type StubPlacement = 'start' | 'end' | 'foot'

/** A card shaped as a ticket: the body, a dashed perforation with a notch at each end, and a
 * tear-off stub. The notches are cut in the page background; set ``onBand`` when the ticket sits on
 * a band, so they're cut in the band's colour. Set ``decorativeStub`` when the stub only repeats what the body
 * says, so screen readers skip it. */
export function TicketStub({
  children,
  stub,
  stubAt = 'end',
  tone = 'plain',
  as: Tag = 'div',
  decorativeStub = false,
  onBand = false,
  className,
}: {
  children: ReactNode
  stub: ReactNode
  stubAt?: StubPlacement
  tone?: 'plain' | 'primary'
  as?: ElementType
  decorativeStub?: boolean
  onBand?: boolean
  className?: string
}) {
  const classes = ['ticket', `ticket--stub-${stubAt}`, `ticket--${tone}`, onBand && 'ticket--on-band', className].filter(Boolean)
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
