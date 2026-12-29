import type { ElementType, ReactNode } from 'react'

import { TicketIcon, TickIcon } from '../icons'
import { TicketStub } from '../ui/TicketStub'
import type { PlanCopy } from './plans'
import './PlanTicket.css'

/** The price, and what it's per. */
function PlanPrice({ price, per }: { price: string; per?: string }) {
  return (
    <p className="plan-ticket__price">
      <span className="plan-ticket__amount">{price}</span>
      {per && <span className="plan-ticket__per">{per}</span>}
    </p>
  )
}

/**
 * A plan as a ticket, for the pricing page: its features listed, and a tear-off foot holding the
 * code and ``action``. The Event Pass is drawn in the primary colour.
 */
export function PlanTicket({
  plan,
  action,
  as = 'div',
  nameAs: Name = 'h3',
}: {
  plan: PlanCopy
  /** The button in the ticket's foot. */
  action?: ReactNode
  as?: ElementType
  nameAs?: 'h2' | 'h3' | 'p'
}) {
  return (
    <TicketStub
      as={as}
      stubAt="foot"
      tone={plan.featured ? 'primary' : 'plain'}
      className="plan-ticket plan-ticket--full"
      stub={
        <>
          <span className="ticket-code" aria-hidden="true">
            {plan.code}
          </span>
          {action}
        </>
      }
    >
      <Name className="plan-ticket__name">
        {plan.featured && <TicketIcon size={20} />}
        {plan.name}
      </Name>
      <PlanPrice price={plan.price} per={plan.per} />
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
    </TicketStub>
  )
}

/** A plan as a smaller ticket, for the home page: the plan in one line, its code down a decorative
 * stub at the side. */
export function PlanTicketShort({ plan, as = 'div' }: { plan: PlanCopy; as?: ElementType }) {
  return (
    <TicketStub
      as={as}
      stubAt="end"
      tone={plan.featured ? 'primary' : 'plain'}
      decorativeStub
      className="plan-ticket plan-ticket--short"
      stub={<span className="ticket-code ticket-code--vertical">{plan.code}</span>}
    >
      <p className="plan-ticket__name">{plan.name}</p>
      <PlanPrice price={plan.price} per={plan.perShort} />
      <p className="plan-ticket__summary">{plan.summary}</p>
    </TicketStub>
  )
}
