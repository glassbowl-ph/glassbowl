import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'

import { EmptyState, ErrorPage, EventUnavailable } from './PageStatus'

afterEach(cleanup)

test('an error page has its eyebrow over the heading, an alert named by its title, and "Or try" links', () => {
  render(
    <MemoryRouter>
      <ErrorPage
        eyebrow="Error 404"
        heading="Page not found"
        title="We can’t find that page"
        action={<a href="/">Go to the home page</a>}
        links={[
          { label: 'Check a draw', to: '/check' },
          { label: 'FAQ', to: '/faq' },
        ]}
        figure={<span data-testid="figure" />}
      >
        The link may be mistyped.
      </ErrorPage>
    </MemoryRouter>,
  )

  expect(screen.getByText('Error 404')).toBeDefined()
  expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeDefined()
  const alert = screen.getByRole('alert', { name: 'We can’t find that page' })
  expect(within(alert).getByText('The link may be mistyped.')).toBeDefined()
  const others = within(screen.getByRole('navigation', { name: 'Or try' }))
  expect(others.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
    ['Check a draw', '/check'],
    ['FAQ', '/faq'],
  ])
  expect(screen.getByTestId('figure')).toBeDefined()
})

test('an error page without the new parts is as before', () => {
  render(
    <MemoryRouter>
      <EventUnavailable />
    </MemoryRouter>,
  )
  // Said once: the heading names the alert, with no second heading or subtitle repeating it.
  expect(screen.getByRole('heading', { level: 1, name: 'This event isn’t available' })).toBeDefined()
  expect(screen.getAllByRole('heading')).toHaveLength(1)
  const alert = screen.getByRole('alert', { name: 'This event isn’t available' })
  expect(alert.textContent).toBe(
    'Its organiser may have deleted it, or your account isn’t one of its owners or operators. Public draw records stay open at their link.',
  )
  expect(screen.queryByRole('navigation', { name: 'Or try' })).toBeNull()
})

test('an error page without a title reads its message as the lead, with something to do instead under it', () => {
  render(
    <MemoryRouter>
      <ErrorPage eyebrow="Public record" heading="No record at this address" aside={<form aria-label="Record link" />}>
        The link may be cut short.
      </ErrorPage>
    </MemoryRouter>,
  )

  const alert = screen.getByRole('alert', { name: 'No record at this address' })
  expect(within(alert).queryByRole('heading')).toBeNull()
  expect(within(alert).getByText('The link may be cut short.')).toBeDefined()
  expect(screen.getByRole('form', { name: 'Record link' })).toBeDefined()
})

test('an empty state has its heading, its words and its action', () => {
  render(
    <EmptyState heading="No events yet" action={<button type="button">New event</button>}>
      Create an event, upload your list of entries, and run a draw anyone can check.
    </EmptyState>,
  )
  const empty = within(screen.getByRole('region', { name: 'No events yet' }))
  expect(empty.getByRole('heading', { level: 2, name: 'No events yet' })).toBeDefined()
  expect(empty.getByText(/Create an event/)).toBeDefined()
  expect(empty.getByRole('button', { name: 'New event' })).toBeDefined()
})
