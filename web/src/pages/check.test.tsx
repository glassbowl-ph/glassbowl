import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'

import { RECORD_LINK_MESSAGES } from '../components/public/recordLink'
import { routes } from '../routes'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const ID = '3f2b8c1e-9a4d-4e7f-b6c2-1d5e8f9a0b3c'

/** The check page in the app's own routes, with a fetch that never answers (the record, once
 * opened, would ask the API for itself). */
async function renderCheck() {
  const fetch = vi.fn(() => new Promise<Response>(() => {}))
  vi.stubGlobal('fetch', fetch)
  const router = createMemoryRouter(routes, { initialEntries: ['/check'] })
  render(<RouterProvider router={router} />)
  await screen.findByRole('heading', { name: 'Find an event’s public record', level: 1 })
  return { router, fetch }
}

const field = () => screen.getByLabelText('Public record link')

function openLink(link: string) {
  fireEvent.change(field(), { target: { value: link } })
  fireEvent.click(screen.getByRole('button', { name: 'Open the record' }))
}

test('the check page asks for the record link, offers the QR code, and never calls the API', async () => {
  const { fetch } = await renderCheck()
  const main = within(screen.getByRole('main'))
  expect(main.getByText('Check a draw', { selector: '.page-eyebrow' })).toBeDefined()
  expect(main.getByText(/Paste its link to open it and re-run every draw on your own device/)).toBeDefined()
  expect(field().getAttribute('placeholder')).toBe('https://glassbowl.app/v/…')
  expect(main.getByRole('button', { name: 'Open the record' })).toBeDefined()
  expect(main.getByText('At the event?')).toBeDefined()
  expect(main.getByText(/Scan the QR code on the projector with your phone’s camera/)).toBeDefined()
  expect(main.getByRole('link', { name: 'How checking a draw works →' }).getAttribute('href')).toBe('/how-it-works')
  expect(main.getByText('Checking is free for anyone, on every plan.')).toBeDefined()
  // No camera: the phone's own camera app reads the QR code.
  expect(document.querySelector('video, input[type="file"]')).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

test('the nav marks Check a draw as the current page', async () => {
  await renderCheck()
  const nav = within(screen.getByRole('navigation', { name: 'Glassbowl' }))
  const current = nav.getAllByRole('link', { current: 'page', hidden: true })
  expect(current.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
    ['Check a draw', '/check'],
    ['Check a draw', '/check'],
  ])
})

test('a pasted record link opens the public record, with no lookup first', async () => {
  const { router, fetch } = await renderCheck()
  fireEvent.change(field(), { target: { value: `  https://www.glassbowl.app/v/${ID.toUpperCase()}/?from=projector  ` } })
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Open the record' }))
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/v/${ID}`))
})

test.each([
  ['', RECORD_LINK_MESSAGES.empty],
  ['spring-fair', RECORD_LINK_MESSAGES['not-a-link']],
  ['https://example.com/v/' + ID, RECORD_LINK_MESSAGES['not-a-link']],
  ['glassbowl.app/v/3f2b8c1e', RECORD_LINK_MESSAGES['bad-id']],
  ['https://glassbowl.app/v/', RECORD_LINK_MESSAGES['bad-id']],
])('%j stays on the page and says why', async (link, message) => {
  const { router, fetch } = await renderCheck()
  openLink(link)
  expect(screen.getByRole('alert').textContent).toBe(message)
  expect(field().getAttribute('aria-invalid')).toBe('true')
  expect(document.activeElement).toBe(field())
  expect(router.state.location.pathname).toBe('/check')
  expect(fetch).not.toHaveBeenCalled()

  // Typing again clears the message.
  fireEvent.change(field(), { target: { value: 'g' } })
  expect(screen.queryByRole('alert')).toBeNull()
})
