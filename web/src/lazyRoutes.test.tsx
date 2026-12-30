import { render, screen } from '@testing-library/react'
import { createMemoryRouter, Outlet, type RouteObject, RouterProvider } from 'react-router'
import { expect, test, vi } from 'vitest'

import { loadMatchedRoutes } from './lazyRoutes'

const Check = () => <h1>Check</h1>
const Console = () => <h1>Console</h1>

function tree() {
  const loadCheck = vi.fn(async () => ({ Component: Check }))
  const loadConsole = vi.fn(async () => ({ Component: Console }))
  const routes: RouteObject[] = [
    {
      element: <Outlet />,
      children: [
        { path: '/check', lazy: loadCheck },
        { element: <Outlet />, children: [{ path: '/events/:eventId/console', lazy: loadConsole }] },
      ],
    },
  ]
  return { routes, loadCheck, loadConsole }
}

test('loads only the lazy routes that match', async () => {
  const { routes, loadCheck, loadConsole } = tree()
  const loaded = await loadMatchedRoutes(routes, '/check')
  const [check, layout] = loaded[0].children ?? []
  expect(check.lazy).toBeUndefined()
  expect(check.Component).toBe(Check)
  expect(layout.children?.[0].lazy).toBe(loadConsole)
  expect(loadCheck).toHaveBeenCalledOnce()
  expect(loadConsole).not.toHaveBeenCalled()
})

test('never changes the routes it is given', async () => {
  const { routes, loadCheck } = tree()
  const before = JSON.stringify(routes)
  await loadMatchedRoutes(routes, '/check')
  expect(JSON.stringify(routes)).toBe(before)
  expect(routes[0].children?.[0].lazy).toBe(loadCheck)
  expect(routes[0].children?.[0].Component).toBeUndefined()
})

test('an address that matches nothing loads nothing', async () => {
  const { routes, loadCheck, loadConsole } = tree()
  await loadMatchedRoutes(routes, '/nowhere')
  expect(loadCheck).not.toHaveBeenCalled()
  expect(loadConsole).not.toHaveBeenCalled()
})

test('rejects the object form of lazy', async () => {
  const routes: RouteObject[] = [{ path: '/', lazy: { Component: async () => Check } }]
  await expect(loadMatchedRoutes(routes, '/')).rejects.toThrow(/function form/)
})

test('the router it feeds starts initialised and renders the page at once', async () => {
  const { routes } = tree()
  const router = createMemoryRouter(await loadMatchedRoutes(routes, '/check'), { initialEntries: ['/check'] })
  expect(router.state.initialized).toBe(true)
  render(<RouterProvider router={router} />)
  // Synchronously: no fallback first, then the page.
  expect(screen.getByRole('heading', { name: 'Check' })).toBeTruthy()
})
