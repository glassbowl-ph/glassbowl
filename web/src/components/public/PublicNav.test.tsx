import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'

import { SIGNED_IN_KEY } from '../../auth/signedInHint'
import { PublicFooter, PublicNav } from './PublicNav'

afterEach(() => {
  cleanup()
  localStorage.removeItem(SIGNED_IN_KEY)
})

function renderAt(path: string) {
  const page = (
    <>
      <PublicNav />
      <PublicFooter />
    </>
  )
  const router = createMemoryRouter(
    ['/', '/how-it-works', '/pricing', '/check', '/faq', '/terms', '/privacy', '/sign-in', '/events'].map((p) => ({ path: p, element: page })),
    { initialEntries: [path] },
  )
  render(<RouterProvider router={router} />)
  return router
}

const menuButton = () => screen.getByLabelText('Menu')
// The menu folds open only when the nav is narrow; jsdom applies no container query, so its parts
// count as hidden to role queries.
const menu = () => within(document.getElementById(menuButton().getAttribute('aria-controls') ?? '') as HTMLElement)

test('the nav links the sections in order and marks the current page', () => {
  renderAt('/pricing')
  const bar = within(screen.getByRole('navigation', { name: 'Glassbowl' }).querySelector('.public-nav__links') as HTMLElement)
  expect(bar.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')])).toEqual([
    ['How it works', '/how-it-works', null],
    ['Pricing', '/pricing', 'page'],
    ['Check a draw', '/check', null],
    ['FAQ', '/faq', null],
  ])
})

test('on the check page, Check a draw is the current page in the bar, the menu and the footer', () => {
  renderAt('/check')
  const current = screen.getAllByRole('link', { current: 'page', hidden: true })
  expect(current.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
    ['Check a draw', '/check'],
    ['Check a draw', '/check'],
    ['Check a draw', '/check'],
  ])
  expect(menu().getByRole('link', { name: 'Check a draw', hidden: true }).getAttribute('aria-current')).toBe('page')
  const footer = within(screen.getByRole('navigation', { name: 'Footer' }))
  expect(footer.getByRole('link', { name: 'Check a draw' }).getAttribute('aria-current')).toBe('page')
})

test.each([
  ['/', 'Home'],
  ['/how-it-works', 'How it works'],
  ['/pricing', 'Pricing'],
  ['/check', 'Check a draw'],
  ['/faq', 'FAQ'],
  ['/terms', 'Terms'],
  ['/privacy', 'Privacy'],
])('on %s the footer marks %s, and only it, as the current page', (path, label) => {
  renderAt(path)
  const footer = within(screen.getByRole('navigation', { name: 'Footer' }))
  expect(footer.getAllByRole('link', { current: 'page' }).map((a) => a.textContent)).toEqual([label])
})

test('Esc closes the menu and puts focus back on its button', () => {
  renderAt('/faq')
  fireEvent.click(menuButton())
  expect(menuButton().getAttribute('aria-expanded')).toBe('true')
  expect(menu().getAllByRole('link', { hidden: true }).map((a) => a.textContent)).toEqual([
    'How it works',
    'Pricing',
    'Check a draw',
    'FAQ',
    'Start free',
    'Sign in',
  ])

  const focus = vi.spyOn(menuButton(), 'focus')
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(menuButton().getAttribute('aria-expanded')).toBe('false')
  expect(focus).toHaveBeenCalled()
})

test('focus leaving the nav closes the menu, so Tab never lands on the page hidden under it', () => {
  renderAt('/faq')
  const outside = document.createElement('button')
  document.body.append(outside)
  fireEvent.click(menuButton())
  const links = menu().getAllByRole('link', { hidden: true })
  // Within the nav (back to the button, or to the next link), the menu stays open.
  fireEvent.blur(links[0]!, { relatedTarget: links[1] })
  fireEvent.blur(links[0]!, { relatedTarget: menuButton() })
  // Away from the window altogether (no related target), it stays open too.
  fireEvent.blur(links.at(-1)!, { relatedTarget: null })
  expect(menuButton().getAttribute('aria-expanded')).toBe('true')
  // Tab past its last link, into the page: closed.
  fireEvent.blur(links.at(-1)!, { relatedTarget: outside })
  expect(menuButton().getAttribute('aria-expanded')).toBe('false')
  outside.remove()
})

test('the open menu dims the page under it, and a click there closes it', () => {
  renderAt('/faq')
  const scrim = () => document.querySelector('.public-menu-scrim')
  expect(scrim()).toBeNull()
  fireEvent.click(menuButton())
  expect(scrim()?.getAttribute('aria-hidden')).toBe('true')
  fireEvent.click(scrim()!)
  expect(menuButton().getAttribute('aria-expanded')).toBe('false')
  expect(scrim()).toBeNull()
})

test('following a link from the menu closes it', async () => {
  const router = renderAt('/faq')
  fireEvent.click(menuButton())
  fireEvent.click(menu().getByRole('link', { name: 'Pricing', hidden: true }))
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/pricing'))
  expect(menuButton().getAttribute('aria-expanded')).toBe('false')
})

test('a browser that has signed in sees Your events instead of Sign in, in the bar and the menu', () => {
  localStorage.setItem(SIGNED_IN_KEY, '1')
  renderAt('/')
  const links = screen.getAllByRole('link', { name: 'Your events', hidden: true })
  expect(links.map((a) => a.getAttribute('href'))).toEqual(['/events', '/events'])
  expect(screen.queryByRole('link', { name: 'Sign in', hidden: true })).toBeNull()
})

test('on the sign-in page the nav leaves out its own way in, in the bar and the menu', () => {
  render(
    <RouterProvider router={createMemoryRouter([{ path: '/sign-in', element: <PublicNav wayIn={false} /> }], { initialEntries: ['/sign-in'] })} />,
  )
  expect(screen.queryByRole('link', { name: 'Sign in', hidden: true })).toBeNull()
  expect(screen.queryByRole('link', { name: 'Start free', hidden: true })).toBeNull()
  expect(menu().getAllByRole('link', { hidden: true }).map((a) => a.textContent)).toEqual(['How it works', 'Pricing', 'Check a draw', 'FAQ'])
})

test('the footer links home, the sections, the legal pages and contact, under the year', () => {
  renderAt('/')
  const footer = within(screen.getByRole('contentinfo'))
  expect(footer.getByText(`© ${new Date().getFullYear()} Glassbowl`)).toBeDefined()
  expect(
    within(footer.getByRole('navigation', { name: 'Footer' }))
      .getAllByRole('link')
      .map((a) => [a.textContent, a.getAttribute('href')]),
  ).toEqual([
    ['Home', '/'],
    ['How it works', '/how-it-works'],
    ['Pricing', '/pricing'],
    ['Check a draw', '/check'],
    ['FAQ', '/faq'],
    ['Terms', '/terms'],
    ['Privacy', '/privacy'],
    ['Contact', 'mailto:hello@glassbowl.app'],
  ])
})
