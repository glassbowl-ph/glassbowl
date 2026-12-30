import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { TicketStub } from './TicketStub'

afterEach(cleanup)

test('a ticket renders as the element asked for, with its stub', () => {
  render(
    <ul>
      <TicketStub as="li" stub="409 entries">
        Spring Fair Raffle 2027
      </TicketStub>
    </ul>,
  )
  const ticket = screen.getByRole('listitem')
  expect(ticket.textContent).toBe('Spring Fair Raffle 2027409 entries')
  expect(screen.getByText('409 entries').getAttribute('aria-hidden')).toBeNull()
})

test('a stub that only repeats the body is hidden from screen readers', () => {
  render(
    <TicketStub stub="2" stubAt="start" decorativeStub>
      <h3>Batch 2</h3>
    </TicketStub>,
  )
  expect(screen.getByText('2').getAttribute('aria-hidden')).toBe('true')
  expect(screen.getByRole('heading', { name: 'Batch 2' })).toBeDefined()
})

test('the stub sits before the body only at the start', () => {
  const { container } = render(
    <>
      <TicketStub stub="S" stubAt="start" tone="primary">
        A
      </TicketStub>
      <TicketStub stub="S" stubAt="foot">
        B
      </TicketStub>
    </>,
  )
  const [start, foot] = container.querySelectorAll('.ticket')
  expect(start.className).toBe('ticket ticket--stub-start ticket--primary')
  expect(start.textContent).toBe('SA')
  expect(foot.textContent).toBe('BS')
})

test('a start stub can stack on top on a phone', () => {
  const { container } = render(
    <TicketStub stub="409" stubAt="start" stackNarrow>
      Spring Fair
    </TicketStub>,
  )
  expect(container.firstElementChild?.className).toContain('ticket--stack-narrow')
})

test('a ticket without a stub, or with a null one, is its body alone', () => {
  const { container } = render(
    <>
      <TicketStub tone="primary">Spring Fair</TicketStub>
      <TicketStub stub={null}>Autumn Fair</TicketStub>
    </>,
  )
  for (const ticket of container.querySelectorAll('.ticket')) {
    expect(ticket.querySelector('.ticket__stub')).toBeNull()
    expect([...ticket.classList].some((name) => name.startsWith('ticket--stub-'))).toBe(false)
  }
  expect(container.textContent).toBe('Spring FairAutumn Fair')
})
