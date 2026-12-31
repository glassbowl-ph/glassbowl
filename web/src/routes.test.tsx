import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { createMemoryRouter, type NonIndexRouteObject, type RouteObject, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { initials } from './layouts/initials'
import { routes } from './routes'
import { routerAt, slowRouterAt } from './test/router'
import { fakeApi } from './test/fakeApi'

async function open(path: string) {
  const router = await routerAt(path)
  // StrictMode as in main.tsx: effects run twice, so a one-use link spent twice would show.
  render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  )
  return router
}

const HEALTHY = { status: 200, body: { status: 'ok' } }
const SIGNED_OUT = { status: 401, body: { error: { code: 'unauthenticated', message: 'sign in' } } }
const ACCOUNT = { id: 'a1', email: 'jo.smith@example.com' }
const EVENTS = {
  status: 200,
  body: [
    {
      id: 'e1',
      name: 'Spring Fair Raffle 2027',
      role: 'owner',
      frozen_at: '2027-04-01T10:00:00Z',
      pool_root: 'ab',
      plan: 'PASS',
      limits: { entries: 3000, rounds: null, operators: true, logo: true },
      entry_count: 409,
      round_count: 3,
      finished: false,
    },
    {
      id: 'e2',
      name: 'Parish Bazaar Draw',
      role: 'operator',
      frozen_at: null,
      pool_root: null,
      plan: 'FREE',
      limits: { entries: 1000, rounds: 3, operators: false, logo: false },
      entry_count: 0,
      round_count: 0,
      finished: false,
    },
  ],
}
const signInHeading = () => screen.findByRole('heading', { name: 'Sign in' })

beforeEach(() => {
  vi.unstubAllGlobals()
  // A signed-in test leaves the hint behind, and a page then stays blank while the session is checked.
  localStorage.removeItem('glassbowl-signed-in')
})

afterEach(() => {
  cleanup()
})

test('a signed-out visitor is sent to sign in and can ask for a code', async () => {
  const calls = fakeApi({ 'GET /health': HEALTHY, 'GET /me': SIGNED_OUT, 'POST /auth/sign-in': { status: 202 } })
  const router = await open('/events')
  await signInHeading()
  expect(router.state.location.pathname).toBe('/sign-in')
  await waitFor(() => expect(document.title).toBe('Sign in · Glassbowl'))

  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'org@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in code' }))
  await screen.findByRole('heading', { name: 'Check your email' })
  expect(screen.getByRole('group', { name: 'Code' })).toBeDefined()
  const signIn = calls.find((c) => c.path === '/auth/sign-in')
  expect(signIn?.body).toEqual({ email: 'org@example.com' })
  expect(signIn?.headers['X-Glassbowl-Client']).toBe('web')

  fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }))
  await signInHeading()
  expect(screen.getByLabelText('Email')).toHaveProperty('value', 'org@example.com')
})

test('too many links asked for says how long to wait', async () => {
  fakeApi({
    'GET /health': HEALTHY,
    'GET /me': SIGNED_OUT,
    'POST /auth/sign-in': {
      status: 429,
      body: { error: { code: 'rate_limited', message: 'too many sign-in links', details: { limit: 'sign-in links', retry_after: 610 } } },
    },
  })
  await open('/sign-in')
  await signInHeading()
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'org@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in code' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Too many sign-in emails were asked for. Try again in 11 minutes.')
})

test('the link signs in once and lands on the start page, then signing out works', async () => {
  const calls = fakeApi({
    'GET /health': HEALTHY,
    'GET /me': SIGNED_OUT,
    'POST /auth/sign-in/complete': { status: 200, body: ACCOUNT },
    'POST /auth/sign-out': { status: 204 },
    'GET /events': EVENTS,
  })
  const router = await open('/sign-in?token=abc')
  await screen.findByRole('heading', { name: 'Your events' })
  expect(router.state.location.pathname).toBe('/events')
  expect(router.state.location.search).toBe('') // the token is out of the address bar
  expect(calls.filter((c) => c.path === '/auth/sign-in/complete')).toHaveLength(1)

  fireEvent.click(screen.getByRole('button', { name: 'Account: jo.smith@example.com' }))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Sign out' })))
  await signInHeading()
})

test('deleting your account needs your email typed, then signs you out onto the home page', async () => {
  const calls = fakeApi({
    'GET /health': HEALTHY,
    'GET /me': { status: 200, body: ACCOUNT },
    'GET /events': EVENTS,
    'DELETE /me': { status: 204 },
  })
  const router = await open('/events')
  await screen.findByRole('heading', { name: 'Your events' })

  fireEvent.click(screen.getByRole('button', { name: 'Account: jo.smith@example.com' }))
  fireEvent.click(screen.getByRole('button', { name: 'Delete account' }))
  const confirm = screen.getByRole('button', { name: 'Delete my account' }) as HTMLButtonElement
  expect(confirm.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Type jo.smith@example.com to confirm'), {
    target: { value: 'someone@example.com' },
  })
  expect(confirm.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Type jo.smith@example.com to confirm'), {
    target: { value: 'Jo.Smith@example.com' },
  })
  await act(async () => fireEvent.click(confirm))

  expect(calls.find((c) => c.method === 'DELETE')).toMatchObject({ path: '/me', body: { confirm: 'Jo.Smith@example.com' } })
  await screen.findByRole('heading', { name: 'Draw winners everyone can check.', level: 1 })
  expect(router.state.location.pathname).toBe('/')

  // Home confirms it, with focus, once: the state that asked is cleared, so a reload won't.
  const note = screen.getByText('Your account is deleted. Your events’ public records stay checkable.').closest<HTMLElement>('[role="status"]')!
  expect(document.activeElement).toBe(note)
  await waitFor(() => expect(router.state.location.state).toBeNull())
  fireEvent.click(within(note).getByRole('button', { name: 'Dismiss' }))
  expect(screen.queryByText(/^Your account is deleted\./)).toBeNull()
})

test('the delete-account dialog lists the events you own, flags those not fully drawn, and starts in the field', async () => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT }, 'GET /events': EVENTS })
  await open('/events')
  await screen.findByRole('heading', { name: 'Your events' })
  fireEvent.click(screen.getByRole('button', { name: 'Account: jo.smith@example.com' }))
  fireEvent.click(screen.getByRole('button', { name: 'Delete account' }))

  const dialog = screen.getByRole('dialog', { name: 'Delete your account?' })
  expect(document.activeElement).toBe(within(dialog).getByLabelText('Type jo.smith@example.com to confirm'))
  const owned = await within(dialog).findByRole('list')
  // Only the event Jo owns, not the one they help run.
  expect(within(owned).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Spring Fair Raffle 2027'])
  expect(within(dialog).getByText('Spring Fair Raffle 2027 isn’t fully drawn. After this, it never can be.')).toBeDefined()
})

test('cancelling the delete-account dialog returns focus to the account button', async () => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT }, 'GET /events': EVENTS })
  await open('/events')
  await screen.findByRole('heading', { name: 'Your events' })
  fireEvent.click(screen.getByRole('button', { name: 'Account: jo.smith@example.com' }))
  fireEvent.click(screen.getByRole('button', { name: 'Delete account' }))
  // The menu item that opened it went with the menu, so focus goes to the button that opens the menu.
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete your account?' })).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Account: jo.smith@example.com' }))
})

/** Opens ``path`` with the page at ``slowPath`` held back until ``finish()`` (#133). */
async function openSlow(path: string, slowPath: string) {
  const { router, finish } = await slowRouterAt(path, slowPath)
  render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  )
  return { router, finish }
}

/** Waits until the router is waiting for the held-back page, then checks a page is still shown. */
async function whileLoading(router: Awaited<ReturnType<typeof openSlow>>['router']) {
  await waitFor(() => expect(router.state.navigation.state).toBe('loading'))
  expect(document.querySelector('main')).not.toBeNull()
}

/** A signed-out app page while sign-in loads: sign-in's own frame (the public header) around its
 * card as placeholders, saying where it is going. */
function expectSignInFrame() {
  expect(screen.getByText('Taking you to sign in…')).toBeDefined()
  expect(screen.getByRole('navigation', { name: 'Glassbowl' })).toBeDefined()
  expect(document.querySelector('.auth__card[aria-busy="true"] .skeleton')).not.toBeNull()
  // The bowl's column is kept, empty, so nothing moves when sign-in's bowl arrives.
  expect(document.querySelector('.auth__stage')?.childElementCount).toBe(0)
}

/** ``/me`` never answers, so the session stays unknown; whether it has been asked. */
function sessionNeverChecked(): () => boolean {
  let asked = false
  fakeApi({ 'GET /health': HEALTHY, 'GET /events': EVENTS })
  const fetchStub = globalThis.fetch
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!url.endsWith('/me')) return fetchStub(url, init)
    asked = true
    return new Promise<Response>(() => {})
  })
  return () => asked
}

test('while the session is checked, an app page shows sign-in’s frame, not a blank page', async () => {
  sessionNeverChecked()
  await open('/events')
  // The frame comes from a lazily loaded route, which can take more than a second on a loaded machine.
  await screen.findByText('Taking you to sign in…', {}, { timeout: 5000 })
  expectSignInFrame()
  await waitFor(() => expect(document.title).toBe('Sign in · Glassbowl'))
})

test('while the session is checked, a browser signed in here last stays blank, so sign-in never flashes by', async () => {
  localStorage.setItem('glassbowl-signed-in', '1')
  try {
    const asked = sessionNeverChecked()
    await open('/events')
    await waitFor(() => expect(asked()).toBe(true))
    expect(document.querySelector('.auth__card')).toBeNull()
    expect(screen.queryByText('Taking you to sign in…')).toBeNull()
  } finally {
    localStorage.removeItem('glassbowl-signed-in')
  }
})

test('signing in with the link keeps "Signing you in…" up until the events page has loaded', async () => {
  const calls = fakeApi({
    'GET /health': HEALTHY,
    'GET /me': SIGNED_OUT,
    'POST /auth/sign-in/complete': { status: 200, body: ACCOUNT },
    'GET /events': EVENTS,
  })
  const { router, finish } = await openSlow('/sign-in?token=abc', '/events')
  await whileLoading(router)
  expect(screen.getByRole('heading', { name: 'Signing you in…' })).toBeDefined()
  await act(async () => finish())
  await screen.findByRole('heading', { name: 'Your events' })
  expect(router.state.location.pathname).toBe('/events')
  expect(calls.filter((c) => c.path === '/auth/sign-in/complete')).toHaveLength(1)
})

test('signing out says it is taking you to sign in until the sign-in page has loaded', async () => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT }, 'GET /events': EVENTS, 'POST /auth/sign-out': { status: 204 } })
  const { router, finish } = await openSlow('/events', '/sign-in')
  await screen.findByRole('heading', { name: 'Your events' })
  fireEvent.click(screen.getByRole('button', { name: 'Account: jo.smith@example.com' }))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Sign out' })))
  await whileLoading(router)
  expectSignInFrame()
  await act(async () => finish())
  await signInHeading()
  expect(router.state.location.pathname).toBe('/sign-in')
})

test('a session that ends says it is taking you to sign in until the sign-in page has loaded', async () => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT }, 'GET /events': SIGNED_OUT })
  const { router, finish } = await openSlow('/events', '/sign-in')
  await whileLoading(router)
  expectSignInFrame()
  await act(async () => finish())
  await signInHeading()
})

test('a signed-out visit to an app page never opens it, and says where it is going', async () => {
  const calls = fakeApi({ 'GET /health': HEALTHY, 'GET /me': SIGNED_OUT, 'GET /events': EVENTS })
  const { router, finish } = await openSlow('/events', '/sign-in')
  await whileLoading(router)
  expectSignInFrame()
  await waitFor(() => expect(document.title).toBe('Sign in · Glassbowl'))
  await act(async () => finish())
  await signInHeading()
  expect(calls.some((c) => c.path === '/events')).toBe(false)
})

test('deleting your account keeps the events page up while home loads, then lands on home', async () => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT }, 'GET /events': EVENTS, 'DELETE /me': { status: 204 } })
  const { router, finish } = await openSlow('/events', '/')
  await screen.findByRole('heading', { name: 'Your events' })
  fireEvent.click(screen.getByRole('button', { name: 'Account: jo.smith@example.com' }))
  fireEvent.click(screen.getByRole('button', { name: 'Delete account' }))
  fireEvent.change(screen.getByLabelText('Type jo.smith@example.com to confirm'), { target: { value: 'jo.smith@example.com' } })
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete my account' })))
  await whileLoading(router)
  expect(screen.queryByText('Taking you to sign in…')).toBeNull()
  await act(async () => finish())
  await screen.findByRole('heading', { name: 'Draw winners everyone can check.', level: 1 })
  expect(router.state.location.pathname).toBe('/')
})

test('a used or expired link says so', async () => {
  fakeApi({
    'GET /health': HEALTHY,
    'GET /me': SIGNED_OUT,
    'POST /auth/sign-in/complete': {
      status: 401,
      body: { error: { code: 'invalid_sign_in_link', message: 'expired' } },
    },
  })
  await open('/sign-in?token=old')
  await screen.findByText('This sign-in link has expired or was already used.')
})

test('nothing shows until the server is awake', async () => {
  let awake = false
  fakeApi({ 'GET /me': SIGNED_OUT })
  const fetchStub = globalThis.fetch
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
    url.endsWith('/health') ? new Response(null, { status: awake ? 200 : 503 }) : fetchStub(url, init),
  )
  vi.useFakeTimers()
  await open('/sign-in')
  expect(screen.getByText('Waking up Glassbowl. The first visit after a quiet spell can take up to a minute.')).toBeDefined()
  awake = true
  await act(() => vi.advanceTimersByTimeAsync(2_000))
  vi.useRealTimers()
  await signInHeading()
})

test('waking up takes a while: after 10 seconds it says it still is, asking only for /health meanwhile', async () => {
  fakeApi({ 'GET /me': SIGNED_OUT })
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    return new Response(null, { status: 503 })
  })
  vi.useFakeTimers()
  try {
    await open('/sign-in')
    const still = /^Still waking up/
    await act(() => vi.advanceTimersByTimeAsync(9_000))
    expect(screen.queryByText(still)).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    const status = screen.getByRole('status')
    expect(status.textContent).toMatch(still)
    // Announced: no busy element around it holds the update back.
    expect(status.closest('[aria-busy="true"]')).toBeNull()
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every((url) => url.endsWith('/health'))).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})

test('the start page lists the events with their plan, role and status', async () => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT }, 'GET /events': EVENTS })
  await open('/events')
  const spring = (await screen.findByText('Spring Fair Raffle 2027')).closest('li')
  expect(document.title).toBe('Your events · Glassbowl')
  const bazaar = screen.getByText('Parish Bazaar Draw').closest('li')
  expect(spring?.querySelector('.badge--pass')?.textContent).toBe('Event Pass')
  expect(bazaar?.querySelector('.badge--free')?.textContent).toBe('Free')
  expect(spring?.textContent).toContain('Owner')
  expect(spring?.textContent).toContain('List locked in')
  expect(within(spring!).getByRole('link', { name: 'Open console' }).getAttribute('href')).toBe('/events/e1/console')
  expect(spring?.textContent).toContain('409 entries of 3,000')
  expect(spring?.textContent).toContain('3 rounds · not all drawn yet')
  expect(bazaar?.textContent).toContain('Operator')
  expect(bazaar?.textContent).toContain('Setting up')
  expect(bazaar?.textContent).toContain('No rounds yet')
  expect(within(bazaar!).getByRole('link', { name: 'Continue setup' }).getAttribute('href')).toBe('/events/e2')
  expect(screen.getByRole('button', { name: 'Account: jo.smith@example.com' }).textContent).toBe('JS')
})

test('a start page with no events says so, with the way to make one', async () => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT }, 'GET /events': { status: 200, body: [] } })
  await open('/events')
  await screen.findByText('No events yet')
  expect(screen.getAllByRole('link', { name: 'New event' })).toHaveLength(1) // the empty state's, not the header's too
})

test('a finished event says so and links to its record', async () => {
  const [spring] = EVENTS.body as { id: string }[]
  fakeApi({
    'GET /health': HEALTHY,
    'GET /me': { status: 200, body: ACCOUNT },
    'GET /events': { status: 200, body: [{ ...spring, finished: true }] },
  })
  await open('/events')
  const card = (await screen.findByText('Spring Fair Raffle 2027')).closest('li')
  expect(card?.textContent).toContain('Finished')
  expect(card?.textContent).not.toContain('checked') // "Checked" is only ever a verify result
  expect(card?.textContent).toContain('All 3 rounds drawn')
  expect(within(card!).getByRole('link', { name: 'View public record' }).getAttribute('href')).toBe(`/v/${spring.id}`)
  // The event's name opens its page, which still has its entries, private data and winners.
  expect(within(card!).getByRole('link', { name: 'Spring Fair Raffle 2027' }).getAttribute('href')).toBe(`/events/${spring.id}`)
})

test('a page whose code fails to download offers to reload, in place of the app', async () => {
  fakeApi({})
  const root = routes[0] as NonIndexRouteObject
  const failing: RouteObject[] = [
    {
      ...root,
      children: root.children?.map((route) =>
        route.path === '/pricing' ? { path: '/pricing', lazy: () => Promise.reject(new Error('chunk gone')) } : route,
      ),
    },
  ]
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const router = createMemoryRouter(failing, { initialEntries: ['/faq'] })
  render(<RouterProvider router={router} />)
  await screen.findByRole('heading', { level: 1, name: 'Questions about the draw' })
  await act(() => router.navigate('/pricing'))
  await screen.findByRole('heading', { name: "This page didn't load" })
  expect(screen.getByRole('button', { name: 'Reload' })).toBeDefined()
})

test('an address that matches no page says so, without waking the API', async () => {
  const calls = fakeApi({})
  await open('/no-such-page')
  await screen.findByRole('heading', { name: 'Page not found' })
  expect(document.title).toBe('Page not found · Glassbowl')
  expect(screen.getByRole('link', { name: 'Go to the home page' }).getAttribute('href')).toBe('/')
  expect(calls).toHaveLength(0)
})

test('the not-found page has the public header and footer, the record link, other pages to try and a still bowl', async () => {
  fakeApi({})
  await open('/no-such-page')
  await screen.findByRole('heading', { name: 'Page not found' })
  expect(screen.getByText('Error 404')).toBeDefined()
  expect(screen.getByRole('navigation', { name: 'Glassbowl' })).toBeDefined()
  expect(screen.getByRole('contentinfo')).toBeDefined()

  const alert = screen.getByRole('alert', { name: 'We can’t find that page' })
  expect(alert.textContent).toContain('paste the record link instead, or scan the QR code on the projector')
  expect(within(alert).getByRole('link', { name: 'paste the record link' }).getAttribute('href')).toBe('/check')
  const others = within(screen.getByRole('navigation', { name: 'Or try' }))
  expect(others.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
    ['Check a draw', '/check'],
    ['How it works', '/how-it-works'],
    ['Pricing', '/pricing'],
    ['FAQ', '/faq'],
  ])

  // The figure: a still mark bowl, hidden from assistive tech, and one gold ball resting beside it.
  const figure = document.querySelector('.error-page__figure figure') as HTMLElement
  const bowl = figure.querySelector('.bowl')
  expect(bowl?.classList.contains('bowl--mark')).toBe(true)
  expect(bowl?.getAttribute('aria-hidden')).toBe('true')
  expect(figure.querySelectorAll('.winner-ball--landed')).toHaveLength(1)
  expect(within(figure).getByText('This one missed the bowl.')).toBeDefined()
  expect(within(figure).queryByRole('button')).toBeNull()
})

test.each(['/', '/pricing', '/how-it-works', '/check', '/faq', '/privacy', '/terms', '/dpa', '/no-such-page'])(
  '%s starts with the skip link, and has one main for it to jump to',
  async (path) => {
    fakeApi({})
    await open(path)
    await screen.findByRole('main')
    expect(document.body.querySelector('a')?.textContent).toBe('Skip to content')
    expect(document.querySelectorAll('main')).toHaveLength(1)
    expect(screen.getByRole('main').id).toBe('main')
  },
)

test('a new page opens at its top, or at its #hash, and Back returns to where the last one was left', async () => {
  fakeApi({})
  const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const scrollIntoView = vi.fn()
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = scrollIntoView
  let y = 0
  const scrollY = vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y)
  try {
    const router = await open('/')
    await screen.findByRole('main')
    y = 303
    scrollTo.mockClear()
    await act(() => router.navigate('/check'))
    await screen.findByRole('heading', { level: 1, name: /public record/ })
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0)

    y = 0
    await act(() => router.navigate(-1))
    await waitFor(() => expect(screen.queryByRole('heading', { level: 1, name: /public record/ })).toBeNull())
    expect(scrollTo).toHaveBeenLastCalledWith(0, 303)

    await act(() => router.navigate('/faq#faq-checking-a-draw'))
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(document.getElementById('faq-checking-a-draw'))
  } finally {
    scrollTo.mockRestore()
    scrollY.mockRestore()
    Element.prototype.scrollIntoView = original
  }
})

test('the sign-in page and the app pages have one main for the skip link too', async () => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': SIGNED_OUT })
  await open('/sign-in')
  await signInHeading()
  expect(document.querySelectorAll('main')).toHaveLength(1)
  expect(screen.getByRole('main').id).toBe('main')
  cleanup()

  fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT }, 'GET /events': EVENTS })
  await open('/events')
  await screen.findByRole('heading', { name: 'Your events' })
  expect(document.querySelectorAll('main')).toHaveLength(1)
  expect(screen.getByRole('main').id).toBe('main')
})

test('a session that ends while signed in goes back to sign-in', async () => {
  fakeApi({
    'GET /health': HEALTHY,
    'GET /me': { status: 200, body: ACCOUNT },
    'GET /events': { status: 401, body: { error: { code: 'unauthenticated', message: 'expired' } } },
  })
  const router = await open('/events')
  await signInHeading()
  expect(router.state.location.pathname).toBe('/sign-in')
})

test('when checking the session fails, it offers to try again instead of signing out', async () => {
  let up = false
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': SIGNED_OUT })
  const fetchStub = globalThis.fetch
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
    url.endsWith('/me') && !up ? new Response(null, { status: 502 }) : fetchStub(url, init),
  )
  await open('/sign-in')
  await screen.findByText('Glassbowl didn’t answer')
  up = true
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await signInHeading()
})

test('the design preview renders without an account or server', async () => {
  fakeApi({})
  await open('/design')
  await screen.findByRole('heading', { name: 'Design system', level: 1 }, { timeout: 5000 })
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  expect(screen.getAllByText('Verified').length).toBeGreaterThan(0)
})

test('the design preview shows the error, loading and waking states in both themes, and the presenter’s on its stage', async () => {
  fakeApi({})
  await open('/design')
  await screen.findByRole('heading', { name: 'Design system', level: 1 }, { timeout: 5000 })
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  for (const name of ['Light theme', 'Dark theme']) {
    const column = within(screen.getByRole('region', { name }))
    for (const heading of [
      'This event isn’t available',
      'Something went wrong on our side',
      'No record at this address',
      'We couldn’t load this record',
      'Raffle record',
    ])
      expect(column.getByRole('heading', { level: 2, name: heading })).toBeDefined()
    expect(column.getByText('Some of this record didn’t load.')).toBeDefined()
    expect(column.getByLabelText('Loading the ticket check')).toBeDefined()
    expect(column.getByText(/^Still waking up/)).toBeDefined()
    // The event page and setup loading, and the sign-in card while a signed-out page redirects.
    expect(column.getAllByRole('group', { name: 'Loading the event' })).toHaveLength(2)
    expect(column.getByText('Taking you to sign in…').closest('.auth__card')?.getAttribute('aria-busy')).toBe('true')
  }
  expect(document.querySelectorAll('main')).toHaveLength(1)
  const presenter = within(screen.getByRole('region', { name: 'Presenter, large display' }))
  expect(presenter.getByRole('heading', { level: 2, name: 'This event isn’t available.' })).toBeDefined()
})

test('initials come from the email', () => {
  expect(initials('jo.smith@example.com')).toBe('JS')
  expect(initials('organiser@example.com')).toBe('O')
  expect(initials('a-b-c@example.com')).toBe('AB')
})

test('an event the server fails to load shows its support reference', async () => {
  fakeApi({
    'GET /health': HEALTHY,
    'GET /me': { status: 200, body: ACCOUNT },
    'GET /events/e1': {
      status: 500,
      body: { error: { code: 'internal_error', message: 'something went wrong on our side', details: { reference: '7f3a-21c0' } } },
    },
    'GET /events/e1/rounds': { status: 200, body: [] },
    'GET /events/e1/entries': { status: 200, body: { total: 0, frozen: false, entries: [] } },
  })
  await open('/events/e1')
  await screen.findByRole('heading', { level: 1, name: 'Something went wrong on our side' })
  expect(screen.getAllByText(/Something went wrong/)).toHaveLength(1)
  expect(screen.getByText('Error 500')).toBeDefined()
  expect(screen.getByText('Reference: 7f3a-21c0')).toBeDefined()
  expect(document.title).toBe('Something went wrong · Glassbowl')
})

test('an event that can’t be opened is asked for once, not with its rounds and entries', async () => {
  const calls = fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT } })
  await open('/events/e9')
  await screen.findByRole('heading', { name: 'This event isn’t available' })
  expect(document.title).toBe('Not available · Glassbowl')
  // Once per StrictMode run of the effect; never the rounds or the entries.
  expect(new Set(calls.filter((c) => c.path.startsWith('/events/e9')).map((c) => c.path))).toEqual(new Set(['/events/e9']))
})

/** FastAPI's own answer to a path whose event ID isn't a UUID: a validation message no page shows. */
const NOT_A_UUID = {
  status: 422,
  body: { detail: [{ type: 'uuid_parsing', loc: ['path', 'event_id'], msg: 'Input should be a valid UUID', input: 'not-a-uuid' }] },
}

test.each(['/events/not-a-uuid', '/events/not-a-uuid/console', '/events/not-a-uuid/setup/details'])(
  '%s, an address whose event ID isn’t one, shows as not available, never the validation message',
  async (path) => {
    fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT } })
    const fetchStub = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
      url.includes('/events/not-a-uuid')
        ? new Response(JSON.stringify(NOT_A_UUID.body), { status: NOT_A_UUID.status })
        : fetchStub(url, init),
    )
    await open(path)
    await screen.findByRole('heading', { level: 1, name: 'This event isn’t available' })
    expect(screen.queryByText(/valid UUID/)).toBeNull()
    expect(document.title).toBe('Not available · Glassbowl')
  },
)

test.each(['/events/e1', '/events/e1/setup/details'])('%s loads in its own shape, with skeletons, not a line of text', async (path) => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT } })
  const fetchStub = globalThis.fetch
  // The event never answers, so the page stays loading.
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
    url.endsWith('/events/e1') ? new Promise<Response>(() => {}) : fetchStub(url, init),
  )
  await open(path)
  const main = await screen.findByRole('main', { name: 'Loading the event' })
  expect(main.getAttribute('aria-busy')).toBe('true')
  expect(main.querySelector('.skeleton')).not.toBeNull()
  expect(screen.queryByText('Loading the event…')).toBeNull()
})

const HINT = 'glassbowl-signed-in'

test('the logo goes home from the signed-in pages', async () => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT }, 'GET /events': EVENTS })
  await open('/events')
  await screen.findByRole('heading', { name: 'Your events' })
  const logos = screen.getAllByRole('link').filter((link) => link.querySelector('svg, img') && link.getAttribute('href') === '/')
  expect(logos.length).toBeGreaterThan(0)
  expect(screen.getAllByRole('link').some((link) => link.getAttribute('href') === '/events' && link.closest('.topbar__place'))).toBe(false)
})

test('Help opens the FAQ in a new tab, so the page it was pressed on stays open', async () => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT }, 'GET /events': EVENTS })
  await open('/events')
  await screen.findByRole('heading', { name: 'Your events' })
  const help = screen.getByRole('link', { name: 'Help (opens in a new tab)' })
  expect(help.getAttribute('href')).toBe('/faq')
  expect(help.getAttribute('target')).toBe('_blank')
  expect(help.getAttribute('rel')).toBe('noopener')
})

test('the account menu offers to email us, and closes once it is pressed', async () => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT }, 'GET /events': EVENTS })
  await open('/events')
  fireEvent.click(await screen.findByRole('button', { name: `Account: ${ACCOUNT.email}` }))
  const email = screen.getByRole('link', { name: 'Email us' })
  expect(email.getAttribute('href')).toMatch(/^mailto:/)
  fireEvent.click(email)
  expect(screen.queryByRole('link', { name: 'Email us' })).toBeNull()
})

test('the account menu leads back to the events list', async () => {
  fakeApi({
    'GET /health': HEALTHY,
    'GET /me': { status: 200, body: ACCOUNT },
    'GET /events': EVENTS,
    'GET /events/e1': { status: 404, body: { error: { code: 'not_found', message: 'no such event' } } },
  })
  const router = await open('/events/e1')
  fireEvent.click(await screen.findByRole('button', { name: `Account: ${ACCOUNT.email}` }))
  fireEvent.click(screen.getByRole('link', { name: 'Your events' }))
  await screen.findByRole('heading', { name: 'Your events' })
  expect(router.state.location.pathname).toBe('/events')
  expect(screen.queryByRole('link', { name: 'Your events' })).toBeNull() // the menu closed
})

test('the top bar names the open event after Your events, with the setup step', async () => {
  const event = {
    ...EVENTS.body[1],
    id: 'e2',
    role: 'owner',
    date: '2027-04-12',
    time_zone: 'Asia/Manila',
    organiser: 'Parish Council',
    retention_days: 30,
    private_deleted_at: null,
    private_deletion_due: '2027-05-12T16:00:00Z',
  }
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT }, 'GET /events/e2': { status: 200, body: event } })
  await open('/events/e2/setup/details')
  const crumbs = await screen.findByRole('navigation', { name: 'Breadcrumb' })
  await within(crumbs).findByText('Parish Bazaar Draw')
  expect(within(crumbs).getByRole('link', { name: 'Your events' }).getAttribute('href')).toBe('/events')
  expect(within(crumbs).getByText('Parish Bazaar Draw').getAttribute('aria-current')).toBe('page')
  expect(screen.getByText('Setting up · step 1 of 6')).toBeDefined()
  expect(document.title).toBe('Setting up · step 1 of 6 · Parish Bazaar Draw · Glassbowl')
})

test('the public nav shows Sign in, or Your events once the browser has signed in, with no request', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  localStorage.removeItem(HINT)
  await open('/pricing')
  const nav = () => within(screen.getByRole('navigation', { name: 'Glassbowl' }))
  await screen.findByRole('link', { name: 'Sign in' })
  expect(nav().queryByRole('link', { name: 'Your events' })).toBeNull()
  cleanup()

  localStorage.setItem(HINT, '1')
  await open('/pricing')
  // Desktop and phone menu both.
  const links = await screen.findAllByRole('link', { name: 'Your events', hidden: true })
  expect(links).toHaveLength(2)
  for (const link of links) expect(link.getAttribute('href')).toBe('/events')
  expect(screen.queryByRole('link', { name: 'Sign in', hidden: true })).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
  localStorage.removeItem(HINT)
})

test('signing in sets the hint; signing out, deleting the account and a 401 clear it', async () => {
  localStorage.removeItem(HINT)
  const calls = fakeApi({
    'GET /health': HEALTHY,
    'GET /me': SIGNED_OUT,
    'POST /auth/sign-in/complete': { status: 200, body: ACCOUNT },
    'POST /auth/sign-out': { status: 204 },
    'GET /events': EVENTS,
  })
  await open('/sign-in?token=abc')
  await screen.findByRole('heading', { name: 'Your events' })
  expect(localStorage.getItem(HINT)).toBe('1')
  fireEvent.click(screen.getByRole('button', { name: 'Account: jo.smith@example.com' }))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Sign out' })))
  await signInHeading()
  expect(localStorage.getItem(HINT)).toBeNull()
  expect(calls.length).toBeGreaterThan(0)
  cleanup()

  localStorage.setItem(HINT, '1')
  fakeApi({
    'GET /health': HEALTHY,
    'GET /me': { status: 200, body: ACCOUNT },
    'GET /events': { status: 401, body: { error: { code: 'unauthenticated', message: 'expired' } } },
  })
  await open('/events')
  await signInHeading()
  expect(localStorage.getItem(HINT)).toBeNull()
  cleanup()

  localStorage.setItem(HINT, '1')
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': { status: 200, body: ACCOUNT }, 'GET /events': EVENTS, 'DELETE /me': { status: 204 } })
  await open('/events')
  await screen.findByRole('heading', { name: 'Your events' })
  fireEvent.click(screen.getByRole('button', { name: 'Account: jo.smith@example.com' }))
  fireEvent.click(screen.getByRole('button', { name: 'Delete account' }))
  fireEvent.change(screen.getByLabelText('Type jo.smith@example.com to confirm'), { target: { value: ACCOUNT.email } })
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete my account' })))
  await waitFor(() => expect(localStorage.getItem(HINT)).toBeNull())
})
