import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'

import { routes } from '../routes'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function open(path: string) {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)
  return fetch
}

test('how it works walks through five steps, keeps the method folded away, and needs no server', async () => {
  const fetch = open('/how-it-works')

  await screen.findByRole('heading', { name: 'How the draw picks its winners', level: 1 })
  expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
    'The list is locked in',
    'The draw is locked in before its random number exists',
    'The random number comes from outside',
    'The number shuffles the list',
    'Anyone can check',
  ])
  expect(
    screen.getByRole('link', { name: 'Visit drand, the source of the random number' }).getAttribute('href'),
  ).toBe('https://drand.love')

  const detail = screen.getByText('The full detail').closest('details') as HTMLDetailsElement
  expect(detail.open).toBe(false)
  fireEvent.click(screen.getByText('The full detail'))
  expect(detail.open).toBe(true)
  expect(within(detail).getByText('SHA-256("glassbowl-draw/v1" || random number || commitment hash)')).toBeDefined()
  expect(within(detail).getByRole('link', { name: 'Specification' }).getAttribute('href')).toBe(
    'https://github.com/glassbowl-ph/glassbowl/blob/main/spec/glassbowl-draw-v1.md',
  )
  expect(within(detail).getByRole('link', { name: 'Specification' }).getAttribute('target')).toBe('_blank')

  expect(screen.getByRole('link', { name: 'Read the FAQ →' }).getAttribute('href')).toBe('/faq')
  expect(fetch).not.toHaveBeenCalled()
})

test('the FAQ has two groups of questions that open in place, the first of each open, and needs no server', async () => {
  const fetch = open('/faq')

  await screen.findByRole('heading', { name: 'Questions about the draw', level: 1 })
  const draw = within(screen.getByRole('region', { name: 'The draw' }))
  const checking = within(screen.getByRole('region', { name: 'Checking a draw' }))
  const questions = (group: typeof draw) => group.getAllByRole('group') as HTMLDetailsElement[]
  expect(questions(draw)).toHaveLength(6)
  expect(questions(checking)).toHaveLength(5)
  expect(questions(draw).map((q) => q.open)).toEqual([true, false, false, false, false, false])
  expect(questions(checking)[0].open).toBe(true)

  const freeQuestion = checking.getByText('Does checking a draw cost anything?').closest('details') as HTMLDetailsElement
  fireEvent.click(checking.getByText('Does checking a draw cost anything?'))
  expect(freeQuestion.open).toBe(true)
  expect(within(freeQuestion).getByText('Never. Anyone can check any draw, on every plan, free.')).toBeDefined()

  expect(checking.getByRole('link', { name: 'Visit drand' }).getAttribute('href')).toBe('https://drand.love')
  expect(screen.getByRole('link', { name: 'Read how the draw works →' }).getAttribute('href')).toBe('/how-it-works')
  expect(fetch).not.toHaveBeenCalled()
})

test('the public nav links to the pages in order and marks the current one', async () => {
  open('/faq')

  const nav = within(await screen.findByRole('navigation', { name: 'Glassbowl' }))
  const links = nav.getAllByRole('list')[0]
  expect(within(links).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
    ['How it works', '/how-it-works'],
    ['Pricing', '/pricing'],
    ['Check a draw', '/#check-a-draw'],
    ['FAQ', '/faq'],
  ])
  expect(within(links).getByRole('link', { name: 'FAQ' }).getAttribute('aria-current')).toBe('page')
})

// The menu shows only on narrow screens, and jsdom's window is wider, so its parts count as hidden
// to role queries: they are found by label or with ``hidden: true``.
const phoneMenu = () =>
  within(document.getElementById(screen.getAllByLabelText('Menu')[0].getAttribute('aria-controls') ?? '') as HTMLElement)

test('on phones the sections fold behind a menu that Esc closes, returning focus to its button', async () => {
  open('/faq')

  const menu = (await screen.findAllByLabelText('Menu'))[0]
  expect(document.getElementById(menu.getAttribute('aria-controls') ?? '')?.className).toBe('public-menu')
  expect(menu.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(menu)
  expect(menu.getAttribute('aria-expanded')).toBe('true')
  expect(phoneMenu().getAllByRole('link', { hidden: true }).map((a) => a.textContent)).toEqual([
    'How it works',
    'Pricing',
    'Check a draw',
    'FAQ',
    'Start free',
    'Sign in',
  ])

  // jsdom won't focus what the stylesheet hides at its width, so watch the call itself.
  const focus = vi.spyOn(menu, 'focus')
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(menu.getAttribute('aria-expanded')).toBe('false')
  expect(focus).toHaveBeenCalled()
})

test('following a link from the phone menu closes it', async () => {
  open('/faq')

  fireEvent.click((await screen.findAllByLabelText('Menu'))[0])
  fireEvent.click(phoneMenu().getByRole('link', { name: 'How it works', hidden: true }))
  await screen.findByRole('heading', { name: 'How the draw picks its winners', level: 1 })
  expect(screen.getByLabelText('Menu').getAttribute('aria-expanded')).toBe('false')
})
