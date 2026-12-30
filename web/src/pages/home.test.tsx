import { cleanup, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'

import { routes } from '../routes'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

test('the home page pitches the draw, links to sign-in and pricing, and needs no server', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/'] })} />)

  await screen.findByRole('heading', { name: 'Draw winners everyone can check.', level: 1 })
  const steps = within(screen.getByRole('region', { name: 'Fair by design, not by promise.' }))
  expect(steps.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
    'Lock in your list',
    'A public random number',
    'Anyone can check',
  ])
  expect(screen.getByRole('region', { name: 'Everything for the night itself.' })).toBeDefined()
  const check = within(screen.getByRole('region', { name: 'The audience checks the draw themselves.' }))
  const receipt = within(check.getByRole('figure', { name: 'Example: a check on a phone' }))
  expect(receipt.getAllByRole('listitem').map((line) => line.textContent)).toEqual([
    'The entry list matches its fingerprint (9f3c…7b14)',
    '6 public random numbers from drand, all genuine and signed',
    '13 winners, in the same order',
  ])
  expect(receipt.getByText('Everything checks out')).toBeDefined()
  // Checking a real draw starts on its own page.
  expect(check.getByRole('link', { name: 'Check a draw' }).getAttribute('href')).toBe('/check')

  const plans = within(screen.getByRole('list', { name: 'Plans' }))
  expect(plans.getAllByRole('listitem').map((plan) => plan.querySelector('.plan-ticket__name')?.textContent)).toEqual([
    'Free',
    'Event Pass',
  ])
  expect(plans.getByText('Up to 1,000 entries · 3 rounds · just you')).toBeDefined()
  expect(plans.getByText('per event, paid once')).toBeDefined()
  expect(plans.getByText('Up to 3,000 entries · up to 3 operators')).toBeDefined()
  expect(screen.getByText('Bigger than 3,000 entries? Coming soon.')).toBeDefined()
  for (const link of screen.getAllByRole('link', { name: 'Start free' })) expect(link.getAttribute('href')).toBe('/sign-in')
  expect(screen.getByRole('link', { name: 'See pricing' }).getAttribute('href')).toBe('/pricing')
  expect(screen.getByRole('button', { name: /Switch to (dark|light) theme/ })).toBeDefined()
  expect(fetch).not.toHaveBeenCalled()
})

test('the hero is an illustrated draw, labelled as one, with a pause button', async () => {
  vi.stubGlobal('fetch', vi.fn())
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/'] })} />)
  const demo = within(await screen.findByRole('group', { name: /^Example draw/ }))
  expect(demo.getByText('Illustration · not a real draw')).toBeDefined()
  expect(demo.getByRole('button', { name: 'Pause demo' })).toBeDefined()
  expect(document.querySelector('.home-preview, .pool-band')).toBeNull()
})

test('a malformed section link still opens the home page', async () => {
  vi.stubGlobal('fetch', vi.fn())
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/#%'] })} />)
  expect(await screen.findByRole('heading', { name: 'Draw winners everyone can check.', level: 1 })).toBeDefined()
})
