import type { ElementType, ReactNode } from 'react'

import { TicketIcon, TickIcon } from '../icons'
import { TicketStub } from '../ui/TicketStub'
import type { PlanCopy } from './plans'
import './PlanTicket.css'

/**
 * A plan as a ticket. ``short``: the plan in one line, with its code down a stub at the side (the
 * home page). ``full``: its features listed, and a tear-off foot holding the code and ``action``
 * (the pricing page). The Event Pass is drawn in the primary colour.
 */
export function PlanTicket({
  plan,
  layout = 'full',
  action,
  as = 'div',
  nameAs: Name = 'h3',
  onBand = false,
}: {
  plan: PlanCopy
  layout?: 'short' | 'full'
  /** The button in a ``full`` ticket's foot. */
  action?: ReactNode
  as?: ElementType
  nameAs?: 'h2' | 'h3' | 'p'
  onBand?: boolean
}) {
  const short = layout === 'short'
  const per = short ? plan.perShort : plan.per
  const code = <span className="plan-ticket__code">{plan.code}</span>
  return (
    <TicketStub
      as={as}
      stubAt={short ? 'end' : 'foot'}
      tone={plan.featured ? 'primary' : 'plain'}
      decorativeStub={short}
      onBand={onBand}
      className={`plan-ticket plan-ticket--${layout}`}
      stub={
        short ? (
          code
        ) : (
          <>
            <span aria-hidden="true">{code}</span>
            {action}
          </>
        )
      }
    >
      <Name className="plan-ticket__name">
        {plan.featured && !short && <TicketIcon size={20} />}
        {plan.name}
      </Name>
      <p className="plan-ticket__price">
        <span className="plan-ticket__amount">{plan.price}</span>
        {per && <span className="plan-ticket__per">{per}</span>}
      </p>
      {short ? (
        <p className="plan-ticket__summary">{plan.summary}</p>
      ) : (
        <ul className="plan-ticket__features">
          {plan.features.map((feature) => (
            <li key={feature}>
              <span className="plan-ticket__tick">
                <TickIcon size={12} />
              </span>
              {feature}
            </li>
          ))}
        </ul>
      )}
    </TicketStub>
  )
}
