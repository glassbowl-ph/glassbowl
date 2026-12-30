import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'

import { Stepper } from './Stepper'

afterEach(cleanup)

const steps = () => within(screen.getByRole('navigation', { name: 'Setup steps' })).getAllByRole('listitem')

test('the current step is marked, and the steps before it link back', () => {
  render(
    <MemoryRouter>
      <Stepper current="entries" eventId="e1" />
    </MemoryRouter>,
  )
  const [event, rounds, entries, columns] = steps()
  expect(entries.getAttribute('aria-current')).toBe('step')
  expect(within(event).getByRole('link', { name: /^Event\s?\(done\)$/ }).getAttribute('href')).toBe(
    '/events/e1/setup/details',
  )
  expect(within(rounds).getByRole('link').textContent).toContain('Rounds')
  expect(within(entries).queryByRole('link')).toBeNull()
  expect(within(columns).queryByRole('link')).toBeNull()
})

test('once the list is locked in, every step is done and none links back', () => {
  render(
    <MemoryRouter>
      <Stepper current="complete" eventId="e1" />
    </MemoryRouter>,
  )
  expect(steps().every((step) => step.textContent?.includes('(done)'))).toBe(true)
  expect(screen.queryAllByRole('link')).toHaveLength(0)
  expect(steps().some((step) => step.hasAttribute('aria-current'))).toBe(false)
})

test('steps done beyond the current one stay marked done and link back', () => {
  render(
    <MemoryRouter>
      <Stepper current="details" eventId="e1" doneThrough={3} />
    </MemoryRouter>,
  )
  const [event, rounds, entries, columns] = steps()
  expect(event.getAttribute('aria-current')).toBe('step')
  expect(within(event).queryByRole('link')).toBeNull()
  expect(within(rounds).getByRole('link', { name: /^Rounds\s?\(done\)$/ }).getAttribute('href')).toBe('/events/e1/setup/rounds')
  expect(within(entries).getByRole('link').textContent).toContain('(done)')
  expect(within(columns).queryByRole('link')).toBeNull()
  // The line on from the current step is drawn done, as the next step is.
  expect(event.classList.contains('stepper__step--line-done')).toBe(true)
  expect(rounds.classList.contains('stepper__step--line-done')).toBe(false)
})
