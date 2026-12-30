import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { RouterProvider } from 'react-router'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'

import { routerAt } from '../test/router'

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

test('how it works walks through five steps, keeps the method folded away, and needs no server', async () => {
  const fetch = await open('/how-it-works')

  await screen.findByRole('heading', { name: 'How the draw picks its winners', level: 1 })
  const story = within(screen.getByRole('region', { name: 'The draw, step by step' }))
  expect(story.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
    'The list is locked in',
    'The draw is locked in before its public random number exists',
    'The random number comes from outside',
    'The number shuffles the list',
    'Anyone can check',
  ])
  expect(
    screen.getByRole('link', { name: 'Visit drand, the source of the random number' }).getAttribute('href'),
  ).toBe('https://drand.love')
  expect(screen.getByRole('heading', { name: 'Check the method yourself', level: 2 })).toBeDefined()

  const detail = screen.getByText('The full detail').closest('details') as HTMLDetailsElement
  expect(detail.open).toBe(false)
  fireEvent.click(screen.getByText('The full detail'))
  expect(detail.open).toBe(true)
  expect(within(detail).getByText('SHA-256("glassbowl-draw/v1" || random number || commitment hash)')).toBeDefined()
  expect(within(detail).getByText(/One draw engine runs on the server, in your browser and in the command-line checker/)).toBeDefined()
  expect(within(detail).getByRole('link', { name: 'Specification' }).getAttribute('href')).toBe(
    'https://github.com/glassbowl-ph/glassbowl/blob/main/spec/glassbowl-draw-v1.md',
  )
  expect(within(detail).getByRole('link', { name: 'Specification' }).getAttribute('target')).toBe('_blank')

  expect(screen.getByRole('link', { name: 'Read the FAQ →' }).getAttribute('href')).toBe('/faq')
  expect(screen.queryByText(/not even the organiser/)).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

test('the illustration is labelled as not a real draw and its arrows walk the steps', async () => {
  await open('/how-it-works')

  const stage = within(await screen.findByRole('complementary', { name: 'Illustration of a draw' }))
  expect(stage.getByText('Illustration · not a real draw')).toBeDefined()
  const steps = within(screen.getByRole('region', { name: 'The draw, step by step' })).getAllByRole('listitem')
  const current = () => steps.findIndex((step) => step.getAttribute('aria-current') === 'step')
  const line = () => stage.getByRole('status').textContent

  expect(current()).toBe(0)
  expect(line()).toBe('List locked in · 409 entries · fingerprint 9f3c…7b14')
  expect(line()).not.toMatch(/#/) // no drand round before the batch is locked in
  expect((stage.getByRole('button', { name: 'Previous step' }) as HTMLButtonElement).disabled).toBe(true)
  expect(stage.getByText(/Step 1 of 5/).parentElement?.textContent).toBe('Step 1 of 5 · The list is locked in')

  fireEvent.click(stage.getByRole('button', { name: 'Next step' }))
  expect(current()).toBe(1)
  expect(line()).toBe('Locked in · waiting for public random number #24,815,903')

  fireEvent.click(stage.getByRole('button', { name: 'Next step' }))
  fireEvent.click(stage.getByRole('button', { name: 'Next step' }))
  fireEvent.click(stage.getByRole('button', { name: 'Next step' }))
  expect(current()).toBe(4)
  expect(line()).toBe('Re-run on this phone · same winners')
  expect((stage.getByRole('button', { name: 'Next step' }) as HTMLButtonElement).disabled).toBe(true)
  expect(stage.getByText('all match')).toBeDefined()
  // Public views name entries by ID only: the winners land under their IDs, never a label.
  await waitFor(() => expect(stage.getByRole('list', { name: 'Winners' }).textContent).toContain('GB-0301'), { timeout: 5000 })
  expect(stage.getByRole('list', { name: 'Winners' }).textContent).toBe('Winner 1GB-0151Winner 2GB-0214Winner 3GB-0301')
})

/** A screen whose media queries match exactly ``matching`` (the page's own query strings). */
function screenMatching(...matching: string[]) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: matching.includes(query),
    addEventListener() {},
    removeEventListener() {},
  }))
}

/** The stage's position, as Explainer.css's media queries set it on that screen: sticky where it
 * follows the steps (side by side, or pinned), static where it doesn't. jsdom applies the
 * stylesheet's plain rules but not its media queries, so the test sets it. */
function stageIs(position: 'sticky' | 'static') {
  const style = document.createElement('style')
  style.textContent = `.stage { position: ${position}; }`
  document.head.append(style)
  onTestFinished(() => style.remove())
}

/** Opens how it works, presses the stage's Next, and says which step it scrolled to, and how. */
async function nextScrolls() {
  // jsdom has no scrollIntoView: lend it one for this test.
  const scrolled = vi.fn()
  Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scrolled, configurable: true })
  onTestFinished(() => void Reflect.deleteProperty(Element.prototype, 'scrollIntoView'))
  await open('/how-it-works')
  const stage = within(await screen.findByRole('complementary', { name: 'Illustration of a draw' }))
  fireEvent.click(stage.getByRole('button', { name: 'Next step' }))
  const steps = within(screen.getByRole('region', { name: 'The draw, step by step' })).getAllByRole('listitem')
  expect(steps[1].getAttribute('aria-current')).toBe('step')
  return { scrolled, steps }
}

test('on a phone tall enough for the pinned stage, its arrows scroll the step to rest just below it', async () => {
  screenMatching()
  stageIs('sticky')
  const { scrolled, steps } = await nextScrolls()
  expect(scrolled).toHaveBeenCalledOnce()
  expect(scrolled.mock.contexts[0]).toBe(steps[1])
  expect(scrolled.mock.calls[0][0]).toMatchObject({ block: 'start' })
})

test('side by side, the arrows scroll the step to the middle of the screen', async () => {
  screenMatching('(width >= 960px)')
  stageIs('sticky')
  const { scrolled, steps } = await nextScrolls()
  expect(scrolled.mock.contexts[0]).toBe(steps[1])
  expect(scrolled.mock.calls[0][0]).toMatchObject({ block: 'center' })
})

test('on a short screen, where the stage isn’t pinned, the arrows move only the stage', async () => {
  screenMatching()
  stageIs('static')
  const { scrolled } = await nextScrolls()
  expect(scrolled).not.toHaveBeenCalled()
})

test('each step has its own still, decorative picture of what the stage shows there (shown on short screens only)', async () => {
  await open('/how-it-works')

  await screen.findByRole('heading', { name: 'How the draw picks its winners', level: 1 })
  const steps = [...screen.getByRole('region', { name: 'The draw, step by step' }).querySelectorAll('.story-step')]
  expect(steps).toHaveLength(5)
  const pictures = steps.map((step) => step.querySelector('.step-picture') as HTMLElement)
  expect(pictures.every((picture) => picture?.getAttribute('aria-hidden') === 'true')).toBe(true)
  expect(pictures.every((picture) => picture.textContent?.startsWith('Illustration · not a real draw'))).toBe(true)
  expect(pictures.map((picture) => picture.querySelector('.draw-status-line')?.textContent)).toEqual([
    'List locked in · 409 entries · fingerprint 9f3c…7b14',
    'Locked in · waiting for public random number #24,815,903',
    'Public random number (drand round #24,815,903) is in',
    '3 winners and 2 reserves, in locked-in order',
    'Re-run on this phone · same winners',
  ])
  // Still: no live dot or live region.
  expect(pictures.some((picture) => picture.querySelector('[data-live], [role="status"]'))).toBe(false)
  // Steps 1 to 3 show the bowl with its balls resting: a still mark-size bowl.
  expect(pictures.map((picture) => picture.querySelector('.bowl--mark') !== null)).toEqual([true, true, true, false, false])
  // Gold only on winners: the three winners in step 4, in order with their reserves.
  expect(pictures.map((picture) => picture.querySelectorAll('.winner-ball--landed').length)).toEqual([0, 0, 0, 3, 0])
  expect(pictures[3].textContent).toContain('Winner 1GB-0151Winner 2GB-0214Winner 3GB-0301')
  expect(pictures[3].textContent).toContain('1 · GB-0189')
  expect(pictures[4].textContent).toContain('all match')
  expect(pictures[4].textContent).toContain('Same list: the fingerprint matches')
  expect(screen.getAllByRole('main')).toHaveLength(1)
})

test('the FAQ has two groups of questions that open in place, the first of each open, and needs no server', async () => {
  const fetch = await open('/faq')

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
  expect(screen.queryByText(/neither can we/)).toBeNull()
  expect(screen.getByRole('link', { name: 'Read how the draw works →' }).getAttribute('href')).toBe('/how-it-works')
  expect(screen.getByRole('link', { name: 'Read how it works →' }).getAttribute('href')).toBe('/how-it-works')
  expect(fetch).not.toHaveBeenCalled()
})

test('the FAQ indexes its groups and opens or closes every question at once', async () => {
  await open('/faq')

  const index = within(await screen.findByRole('navigation', { name: 'Groups of questions' }))
  expect(index.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
    ['1The draw6', '#faq-the-draw'],
    ['2Checking a draw5', '#faq-checking-a-draw'],
  ])
  expect(index.getByRole('link', { name: /The draw/ }).getAttribute('aria-current')).toBe('true')
  expect(document.getElementById('faq-the-draw')?.tagName).toBe('SECTION')

  const all = () => document.querySelectorAll<HTMLDetailsElement>('.faq-item')
  fireEvent.click(screen.getByRole('button', { name: 'Open all' }))
  expect([...all()].every((q) => q.open)).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Close all' }))
  expect([...all()].some((q) => q.open)).toBe(false)
  expect(screen.getByRole('button', { name: 'Open all' })).toBeDefined()
})

test('the public nav links to the pages in order and marks the current one', async () => {
  await open('/faq')

  const nav = within(await screen.findByRole('navigation', { name: 'Glassbowl' }))
  const links = nav.getAllByRole('list')[0]
  expect(within(links).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
    ['How it works', '/how-it-works'],
    ['Pricing', '/pricing'],
    ['Check a draw', '/check'],
    ['FAQ', '/faq'],
  ])
  expect(within(links).getByRole('link', { name: 'FAQ' }).getAttribute('aria-current')).toBe('page')
})

// The menu shows only on narrow screens, and jsdom's window is wider, so its parts count as hidden
// to role queries: they are found by label or with ``hidden: true``.
const phoneMenu = () =>
  within(document.getElementById(screen.getAllByLabelText('Menu')[0].getAttribute('aria-controls') ?? '') as HTMLElement)

test('on phones the sections fold behind a menu that Esc closes, returning focus to its button', async () => {
  await open('/faq')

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
  await open('/faq')

  fireEvent.click((await screen.findAllByLabelText('Menu'))[0])
  fireEvent.click(phoneMenu().getByRole('link', { name: 'How it works', hidden: true }))
  await screen.findByRole('heading', { name: 'How the draw picks its winners', level: 1 })
  expect(screen.getByLabelText('Menu').getAttribute('aria-expanded')).toBe('false')
})
