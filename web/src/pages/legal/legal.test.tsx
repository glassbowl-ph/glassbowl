import { cleanup, render, screen, within } from '@testing-library/react'
import { RouterProvider } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'

import { routerAt } from '../../test/router'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function open(path: string) {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  render(<RouterProvider router={await routerAt(path)} />)
  return fetch
}

const sections = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)

test('the privacy notice names the operator, the roles, retention and rights, and needs no server', async () => {
  const fetch = await open('/privacy')

  await screen.findByRole('heading', { name: 'Privacy notice', level: 1 })
  expect(screen.getByText('Last updated 23 December 2026')).toBeDefined()
  expect(sections()).toEqual([
    'Who we are',
    'Who decides what happens to your data',
    'What we keep and why',
    'If you are on an entry list',
    'How long we keep it',
    'Who else sees it',
    'Where your data goes',
    'Cookies and storage',
    'Your rights',
    'How we protect it',
    'Children',
    'Changes',
  ])
  expect(screen.getByText(/Glassbowl is run by Christopher Timario, an individual based in Pasig City, the Philippines/)).toBeDefined()
  expect(screen.getByText(/Data Privacy Act of 2012/)).toBeDefined()
  const who = within(screen.getByRole('region', { name: 'Who else sees it' }))
  for (const name of ['Neon', 'Render', 'Cloudflare', 'Resend']) expect(who.getByText(name)).toBeDefined()
  expect(screen.getByRole('link', { name: 'data processing terms' }).getAttribute('href')).toBe('/dpa')
  expect(fetch).not.toHaveBeenCalled()
})

test('the terms date their own change and say which code is open source', async () => {
  await open('/terms')

  await screen.findByRole('heading', { name: 'Terms of use', level: 1 })
  expect(screen.getByText('Last updated 22 December 2026')).toBeDefined()
  expect(screen.getByText(/The parts for checking draws are open source under the Apache License 2\.0/)).toBeDefined()
  expect(screen.getByText(/the service itself, is public to read but not licensed for reuse/)).toBeDefined()
})

test('the terms put the draw’s legality on the organiser, name Philippine law, and need no server', async () => {
  const fetch = await open('/terms')

  await screen.findByRole('heading', { name: 'Terms of use', level: 1 })
  expect(sections()).toContain('If you run a draw')
  expect(sections()).toContain('Law and disputes')
  expect(screen.getByText(/Getting any licence, permit or approval your draw needs/)).toBeDefined()
  expect(screen.getByText(/governed by the laws of the Philippines/)).toBeDefined()
  expect(screen.getByText(/3 rounds per event, 2 live events at a time/)).toBeDefined()
  expect(screen.getByText(/\$9 per event, paid once, for up to 3,000/)).toBeDefined()
  expect(screen.getByRole('link', { name: 'data processing terms' }).getAttribute('href')).toBe('/dpa')
  expect(fetch).not.toHaveBeenCalled()
})

test('the data processing terms cover Article 28 and list the sub-processors, and need no server', async () => {
  const fetch = await open('/dpa')

  await screen.findByRole('heading', { name: 'Data processing terms', level: 1 })
  expect(screen.getByText('Last updated 19 December 2026')).toBeDefined()
  expect(sections()).toEqual([
    'Who is who',
    'What we process, and why',
    'Your instructions',
    'What we commit to',
    'Sub-processors',
    'Transfers outside the EU',
    'Questions',
  ])
  const subs = within(screen.getByRole('region', { name: 'Sub-processors' }))
  expect(subs.getAllByRole('row')).toHaveLength(5)
  expect(screen.getByRole('link', { name: 'terms of use' }).getAttribute('href')).toBe('/terms')
  expect(fetch).not.toHaveBeenCalled()
})

test('the public footer links home, the sections, the terms and the privacy notice, then contact', async () => {
  await open('/faq')

  const footer = within(await screen.findByRole('contentinfo'))
  expect(footer.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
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

test.each(['/privacy', '/terms', '/dpa'])('%s opens with a contents list linking to each section', async (path) => {
  await open(path)
  await screen.findByRole('heading', { level: 1 })
  const links = within(screen.getByRole('navigation', { name: 'Contents' })).getAllByRole('link')
  expect(links.map((link) => link.textContent)).toEqual(sections())
  const ids = screen.getAllByRole('heading', { level: 2 }).map((h) => `#${h.id}`)
  expect(links.map((link) => link.getAttribute('href'))).toEqual(ids)
})
