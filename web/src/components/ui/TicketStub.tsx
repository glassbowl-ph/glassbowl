import type { ElementType, ReactNode } from 'react'

type StubPlacement = 'start' | 'end' | 'foot'

/** A card shaped as a ticket: the body, a dashed perforation with a notch at each end, and a
 * tear-off stub. The notches are cut in the page background; set ``onBand`` when the ticket sits on
 * a band, so they're cut in the band's colour. Set ``decorativeStub`` when the stub only repeats what the body
 * says, so screen readers skip it. Set ``stackNarrow`` on a ticket with its stub at the start to put the stub
 * on top on a phone, so the body keeps the width (the event page's hero). Without a ``stub``, it's the body alone,
 * edged the same: a ticket with nothing to tear off (a limit no plan lifts yet). */
export function TicketStub({
  children,
  stub,
  stubAt = 'end',
  tone = 'plain',
  as: Tag = 'div',
  decorativeStub = false,
  onBand = false,
  stackNarrow = false,
  className,
}: {
  children: ReactNode
  stub?: ReactNode
  stubAt?: StubPlacement
  tone?: 'plain' | 'primary'
  as?: ElementType
  decorativeStub?: boolean
  onBand?: boolean
  stackNarrow?: boolean
  className?: string
}) {
  const classes = ['ticket', stub !== undefined && `ticket--stub-${stubAt}`, `ticket--${tone}`, onBand && 'ticket--on-band', stackNarrow && 'ticket--stack-narrow', className].filter(Boolean)
  const stubPart = stub !== undefined && (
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
