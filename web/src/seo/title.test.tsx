import { act, cleanup, render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, test } from 'vitest'

import { pageTitle, syncTitle, usePageTitle } from './title'

afterEach(cleanup)

function TitledPage({ parts }: { parts: Array<string | null> }) {
  usePageTitle(...parts)
  return null
}

/** A router over a few made-up pages, its title kept in step as ``main.tsx`` does. */
function syncedRouterAt(path: string) {
  const router = createMemoryRouter(
    [
      { path: '/pricing', element: null },
      { path: '/home', element: null },
      { path: '/events', element: null },
      { path: '/events/:id/console', element: <TitledPage parts={['Console', 'Spring Fair']} /> },
      { path: '/events/:id', element: <TitledPage parts={['Spring Fair']} /> },
    ],
    { initialEntries: [path] },
  )
  syncTitle(router)
  return router
}

test('a page title leaves out the parts not known yet and ends with the app’s name', () => {
  expect(pageTitle('Console', 'Spring Fair')).toBe('Console · Spring Fair · Glassbowl')
  expect(pageTitle('Public record', null, undefined, '')).toBe('Public record · Glassbowl')
  expect(pageTitle()).toBe('Glassbowl')
})

test('a public page keeps its own title, the home page included', async () => {
  const router = syncedRouterAt('/pricing')
  expect(document.title).toBe('Pricing · Glassbowl')
  await act(() => router.navigate('/home'))
  expect(document.title).toBe('Glassbowl · Raffle draws everyone can check')
})

test('an app page without a title of its own is titled with the app’s name', async () => {
  const router = syncedRouterAt('/pricing')
  await act(() => router.navigate('/events'))
  expect(document.title).toBe('Glassbowl')
})

test('a router update on the same path leaves a title the page set', async () => {
  const router = syncedRouterAt('/events')
  document.title = 'Your events · Glassbowl'
  await act(() => router.navigate('/events?page=2'))
  expect(document.title).toBe('Your events · Glassbowl')
})

test('a page’s own title wins over the reset on every move between pages', async () => {
  const router = syncedRouterAt('/events/e1')
  render(<RouterProvider router={router} />)
  expect(document.title).toBe('Spring Fair · Glassbowl')
  await act(() => router.navigate('/events/e1/console'))
  expect(document.title).toBe('Console · Spring Fair · Glassbowl')
  await act(() => router.navigate('/events/e1'))
  expect(document.title).toBe('Spring Fair · Glassbowl')
})
