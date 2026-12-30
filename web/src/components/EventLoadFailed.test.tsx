import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'

import { ApiError } from '../api'
import { EventLoadFailed, EventUnavailable, SomethingWentWrong } from './EventLoadFailed'

afterEach(cleanup)

function renderInRouter(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

test('an unavailable event says so once, under "Error 404", beside the missed ball', () => {
  const { container } = renderInRouter(<EventUnavailable />)
  expect(screen.getByText('Error 404')).toBeDefined()
  // Said once: the heading names the alert, with no second heading or subtitle repeating it.
  expect(screen.getByRole('heading', { level: 1, name: 'This event isn’t available' })).toBeDefined()
  expect(screen.getAllByRole('heading')).toHaveLength(1)
  const alert = screen.getByRole('alert', { name: 'This event isn’t available' })
  expect(alert.textContent).toBe(
    'Its organiser may have deleted it, or your account isn’t one of its owners or operators. Public draw records stay open at their link.',
  )
  expect(container.querySelector('main')).not.toBeNull()
  expect(container.querySelector('.bowl--mark')).not.toBeNull()
  expect(container.querySelector('.winner-ball')).not.toBeNull()
  expect(screen.queryByRole('navigation', { name: 'Or try' })).toBeNull()
})

test('a server failure shows the still bowl, its status and the support reference', () => {
  const error = new ApiError(500, 'internal', 'Internal error', { reference: 'ref-123' })
  const { container } = renderInRouter(<SomethingWentWrong error={error} />)
  expect(screen.getByText('Error 500')).toBeDefined()
  expect(screen.getByRole('heading', { level: 1, name: 'Something went wrong on our side' })).toBeDefined()
  expect(screen.getByText('Reference: ref-123')).toBeDefined()
  expect(container.querySelector('.bowl--mark')).not.toBeNull()
  expect(container.querySelector('.winner-ball')).toBeNull()
})

test.each([
  ['an unavailable event', <EventUnavailable sample key="unavailable" />],
  ['a server failure', <SomethingWentWrong sample error={new ApiError(500, 'x', 'x')} key="failure" />],
])('%s as a sample has no main, an h2 and no alert', (_, sample) => {
  const { container } = renderInRouter(sample)
  expect(container.querySelector('main')).toBeNull()
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
  expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1)
  expect(screen.queryByRole('alert')).toBeNull()
})

test('an event whose address has no valid ID shows as not available, never the validation message', () => {
  const error = new ApiError(422, 'validation_error', 'Input should be a valid UUID')
  renderInRouter(<EventLoadFailed error={error} />)
  expect(screen.getByRole('heading', { level: 1, name: 'This event isn’t available' })).toBeDefined()
  expect(screen.queryByText(/valid UUID/)).toBeNull()
})
