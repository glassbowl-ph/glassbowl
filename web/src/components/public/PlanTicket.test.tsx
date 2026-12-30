import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { PlanTicket, PlanTicketShort } from './PlanTicket'
import { EVENT_PASS_PLAN, FREE_PLAN } from './plans'

afterEach(cleanup)

test('a full ticket lists what the plan allows, with its action in the foot and the code hidden', () => {
  render(<PlanTicket plan={EVENT_PASS_PLAN} nameAs="h2" action={<button type="button">Buy</button>} />)
  expect(screen.getByRole('heading', { level: 2, name: 'Event Pass' })).toBeDefined()
  expect(screen.getByText('$9')).toBeDefined()
  expect(screen.getByText('per event')).toBeDefined()
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(EVENT_PASS_PLAN.features)
  expect(screen.getByRole('button', { name: 'Buy' })).toBeDefined()
  expect(screen.getByText('EVENT PASS').closest('[aria-hidden="true"]')).not.toBeNull()
  expect(screen.getByText('$9').closest('.ticket')?.classList.contains('ticket--primary')).toBe(true)
})

test('a short ticket says the plan in one line, its stub decorative', () => {
  render(
    <ul>
      <PlanTicketShort as="li" plan={FREE_PLAN} />
    </ul>,
  )
  const ticket = within(screen.getByRole('listitem'))
  expect(ticket.queryByRole('heading')).toBeNull()
  expect(ticket.getByText('Up to 1,000 entries · 3 rounds · just you')).toBeDefined()
  expect(ticket.queryByRole('list')).toBeNull()
  expect(ticket.getByText('ADMIT ONE').closest('[aria-hidden="true"]')).not.toBeNull()
  expect(screen.getByRole('listitem').classList.contains('ticket--plain')).toBe(true)
})

test('the plans say exactly what the product allows', () => {
  // The entries are said beside the price, not again in the list.
  expect(FREE_PLAN.per).toBe('up to 1,000 entries')
  expect(FREE_PLAN.features).toEqual([
    'Up to 3 rounds',
    'Just you, the owner',
    '2 live free events at a time',
    'Anyone can check every draw',
    '“Powered by Glassbowl” on screen',
  ])
  expect(EVENT_PASS_PLAN.price).toBe('$9')
  expect(EVENT_PASS_PLAN.summary).toBe('Up to 3,000 entries · up to 3 operators')
})
