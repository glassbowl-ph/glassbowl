import { cleanup, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'

import { routes } from '../routes'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function renderPricing() {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/pricing'] })} />)
  await screen.findByRole('heading', { name: 'Pay per event. Small ones are free.', level: 1 })
  return fetch
}

test('the pricing page shows each plan, needs no server, and says checking is free on all of them', async () => {
  const fetch = await renderPricing()
  expect(screen.getByText(/Checking a draw is never paywalled/)).toBeDefined()
  const plans = within(screen.getByRole('list', { name: 'Plans' }))
    .getAllByRole('listitem')
    .filter((item) => item.classList.contains('plan-ticket'))
  expect(plans).toHaveLength(2)
  const [free, pass] = plans.map((plan) => within(plan))
  expect(free.getByRole('heading', { name: 'Free' })).toBeDefined()
  expect(free.getByText('$0')).toBeDefined()
  // Said once, beside the price, not again in the list.
  expect(free.getByText('up to 1,000 entries')).toBeDefined()
  expect(free.queryByText('Up to 1,000 entries')).toBeNull()
  expect(free.getByText('Up to 3 rounds')).toBeDefined()
  expect(free.getByText('Just you, the owner')).toBeDefined()
  expect(free.getByText('2 live free events at a time')).toBeDefined()
  expect(free.getByText('Anyone can check every draw')).toBeDefined()
  expect(free.getByText('“Powered by Glassbowl” on screen')).toBeDefined()
  expect(free.getByRole('link', { name: 'Start free' }).getAttribute('href')).toBe('/sign-in')
  expect(pass.getByRole('heading', { name: 'Event Pass' })).toBeDefined()
  expect(pass.getByText('$9')).toBeDefined()
  expect(pass.getByText('per event')).toBeDefined()
  expect(pass.getByText('Up to 3,000 entries')).toBeDefined()
  expect(pass.getByText('Up to 3 operators to run the draw with you')).toBeDefined()
  expect(pass.getByText('Your logo on the projector')).toBeDefined()
  expect(pass.getByRole('link', { name: 'Buy Event Pass · $9' }).getAttribute('href')).toBe('/sign-in')
  expect(screen.getByText(/Polar \(polar.sh\), our reseller and the merchant of record, adds any VAT/)).toBeDefined()
  expect(fetch).not.toHaveBeenCalled()
})

test('larger events are one quiet line: coming soon, with no features, quote or button', async () => {
  await renderPricing()
  const later = screen.getByText('Bigger than 3,000 entries?').closest('p') as HTMLElement
  expect(later.textContent).toBe('Bigger than 3,000 entries? Coming soon.')
  expect(within(later).queryByRole('link')).toBeNull()
  expect(within(later).queryByRole('button')).toBeNull()
  expect(screen.queryByRole('heading', { name: 'Larger events' })).toBeNull()
  expect(screen.queryByText(/quote/i)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Not available yet' })).toBeNull()
})

test('the plans side by side, and a receipt showing a check costs nothing', async () => {
  await renderPricing()
  const table = within(screen.getByRole('table'))
  const row = (what: string) =>
    table
      .getByRole('rowheader', { name: what })
      .closest('tr')
      ?.querySelectorAll('td')
  expect([...(row('Entries') ?? [])].map((cell) => cell.textContent)).toEqual(['up to 1,000', 'up to 3,000'])
  expect([...(row('Rounds') ?? [])].map((cell) => cell.textContent)).toEqual(['up to 3', 'Unlimited'])
  expect([...(row('Operators to run the draw') ?? [])].map((cell) => cell.textContent)).toEqual(['Just you', 'Up to 3'])
  expect([...(row('Anyone can check every draw') ?? [])].map((cell) => cell.textContent)).toEqual(['Free', 'Free'])

  const receipt = within(screen.getByRole('figure', { name: 'What a check costs' }))
  expect(receipt.getByText('Re-run every batch')).toBeDefined()
  expect(receipt.getAllByText('$0.00')).toHaveLength(3)
  expect(receipt.getByText('Free')).toBeDefined()
  expect(screen.getByRole('link', { name: 'Read the FAQ →' }).getAttribute('href')).toBe('/faq')
})
