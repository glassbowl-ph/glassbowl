import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'

import { RECORD_LINK_MESSAGES } from './recordLink'
import { RecordLinkForm } from './RecordLinkForm'

afterEach(cleanup)

const ID = '3f2b8c1e-9a4d-4e7f-b6c2-1d5e8f9a0b3c'

function renderForm(onOpen?: (eventId: string) => void) {
  const router = createMemoryRouter(
    [
      { path: '/', element: <RecordLinkForm onOpen={onOpen} /> },
      { path: '/v/:eventId', element: <p>The record</p> },
    ],
    { initialEntries: ['/'] },
  )
  render(<RouterProvider router={router} />)
  return router
}

const field = () => screen.getByLabelText('Public record link')

function openLink(link: string) {
  fireEvent.change(field(), { target: { value: link } })
  fireEvent.click(screen.getByRole('button', { name: 'Open the record' }))
}

test.each([
  ['', RECORD_LINK_MESSAGES.empty],
  ['spring-fair', RECORD_LINK_MESSAGES['not-a-link']],
  ['https://glassbowl.app/v/3f2b8c1e', RECORD_LINK_MESSAGES['bad-id']],
])('%j is refused in place, saying why, with focus back on the field', (link, message) => {
  const onOpen = vi.fn()
  renderForm(onOpen)

  openLink(link)

  expect(screen.getByRole('alert').textContent).toBe(message)
  expect(field().getAttribute('aria-invalid')).toBe('true')
  expect(field().getAttribute('aria-describedby')).toContain(screen.getByRole('alert').id)
  expect(document.activeElement).toBe(field())
  expect(onOpen).not.toHaveBeenCalled()
})

test('the messages say what check.html says', () => {
  expect(RECORD_LINK_MESSAGES).toEqual({
    empty: 'Paste the public record link. Scan the QR code on the projector, or ask the organiser for it.',
    'not-a-link': 'That isn’t a Glassbowl record link. Record links start with glassbowl.app/v/ and end in a long ID.',
    'bad-id':
      'That link looks cut short or mistyped: the ID after /v/ should be 32 letters and numbers in five groups. Copy the whole link again.',
  })
})

test('typing again clears the message', () => {
  renderForm(vi.fn())
  openLink('spring-fair')
  fireEvent.change(field(), { target: { value: 'glassbowl.app/v/' } })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(field().getAttribute('aria-invalid')).toBe('false')
})

test('a record link hands over its event ID, lowercased', () => {
  const onOpen = vi.fn()
  renderForm(onOpen)
  openLink(`https://glassbowl.app/v/${ID.toUpperCase()}?ref=qr`)
  expect(onOpen).toHaveBeenCalledWith(ID)
  expect(screen.queryByRole('alert')).toBeNull()
})

test('by default a record link opens the record, with no request', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const router = renderForm()
  openLink(`glassbowl.app/v/${ID}`)
  await screen.findByText('The record')
  expect(router.state.location.pathname).toBe(`/v/${ID}`)
  expect(fetch).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})
