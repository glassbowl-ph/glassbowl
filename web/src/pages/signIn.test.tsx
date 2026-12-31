import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { routerAt, slowRouterAt } from '../test/router'
import { type Call, type Replies, fakeApi } from '../test/fakeApi'

const HEALTHY = { status: 200, body: { status: 'ok' } }
const SIGNED_OUT = { status: 401, body: { error: { code: 'unauthenticated', message: 'sign in' } } }
const ACCOUNT = { id: 'a1', email: 'org@example.com' }
const SIGNED_IN = { status: 200, body: ACCOUNT }
const codeError = (code: string, details?: unknown) => ({ status: 401, body: { error: { code, message: code, details } } })

beforeEach(() => {
  vi.unstubAllGlobals()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** Opens sign-in, asks for a code for org@example.com and waits for the code screen. */
async function toCodeScreen(replies: Replies) {
  const calls = fakeApi({
    'GET /health': HEALTHY,
    'GET /me': SIGNED_OUT,
    'POST /auth/sign-in': { status: 202 },
    'GET /events': { status: 200, body: [] },
    ...replies,
  })
  const router = await routerAt('/sign-in')
  render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  )
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'org@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in code' }))
  await screen.findByRole('heading', { name: 'Check your email' })
  return { calls, router }
}

const box = (n: number) => screen.getByLabelText(`Digit ${n} of 6`) as HTMLInputElement
const boxes = () => [1, 2, 3, 4, 5, 6].map(box)
const codeCalls = (calls: Call[]) => calls.filter((c) => c.path === '/auth/sign-in/code')

async function type(code: string) {
  for (const [i, digit] of [...code].entries()) {
    await act(async () => fireEvent.change(box(i + 1), { target: { value: digit } }))
  }
}

test('the email is checked in words under the field, not by the browser’s bubble, and nothing is sent until it’s right', async () => {
  const calls = fakeApi({ 'GET /health': HEALTHY, 'GET /me': SIGNED_OUT, 'POST /auth/sign-in': { status: 202 } })
  render(<RouterProvider router={await routerAt('/sign-in')} />)
  const email = await screen.findByLabelText('Email')
  expect(email.closest('form')?.noValidate).toBe(true)
  expect(email.hasAttribute('required')).toBe(false)
  const send = () => act(async () => fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in code' })))

  await send()
  expect(screen.getByText('Enter your email address.')).toBeDefined()
  expect(email.getAttribute('aria-invalid')).toBe('true')
  expect(document.activeElement).toBe(email)

  fireEvent.change(email, { target: { value: 'org@example' } })
  expect(screen.queryByText('Enter your email address.')).toBeNull() // gone as soon as it's typed into
  await send()
  expect(screen.getByText('Enter an email address like you@example.org.')).toBeDefined()
  expect(calls.some((c) => c.path === '/auth/sign-in')).toBe(false)

  fireEvent.change(email, { target: { value: 'org@example.com' } })
  await send()
  await screen.findByRole('heading', { name: 'Check your email' })
  expect(calls.find((c) => c.path === '/auth/sign-in')?.body).toEqual({ email: 'org@example.com' })
})

test('typing the code box by box signs in once the last box is filled', async () => {
  const { calls, router } = await toCodeScreen({ 'POST /auth/sign-in/code': SIGNED_IN })
  expect(box(1).getAttribute('autocomplete')).toBe('one-time-code')
  expect(box(1).getAttribute('inputmode')).toBe('numeric')
  expect(screen.getByText('org@example.com', { selector: 'strong' })).toBeDefined()

  await type('48120')
  expect(codeCalls(calls)).toHaveLength(0)
  expect(document.activeElement).toBe(box(6))
  await type('48120' + '3')

  await screen.findByRole('heading', { name: 'Your events' })
  expect(router.state.location.pathname).toBe('/events')
  expect(codeCalls(calls).map((c) => c.body)).toEqual([
    { email: 'org@example.com', code: '481203' },
  ])
})

test('pasting the code as the email shows it fills every box and signs in', async () => {
  const { calls } = await toCodeScreen({ 'POST /auth/sign-in/code': SIGNED_IN })
  await act(async () => fireEvent.paste(box(1), { clipboardData: { getData: () => ' 481 203 ' } }))
  await screen.findByRole('heading', { name: 'Your events' })
  expect(codeCalls(calls)).toHaveLength(1)
  expect(codeCalls(calls)[0]?.body).toEqual({ email: 'org@example.com', code: '481203' })
})

test('autofill puts the whole code in the first box, and it spreads across them', async () => {
  const { calls } = await toCodeScreen({ 'POST /auth/sign-in/code': SIGNED_IN })
  await act(async () => fireEvent.change(box(1), { target: { value: '481203' } }))
  await screen.findByRole('heading', { name: 'Your events' })
  expect(codeCalls(calls)[0]?.body).toEqual({ email: 'org@example.com', code: '481203' })
})

test('a wrong code is cleared with the tries left; typing it again clears the error and signs in when full', async () => {
  let left = 4
  const { calls } = await toCodeScreen({
    'POST /auth/sign-in/code': () => codeError('wrong_sign_in_code', { attempts_left: left-- }),
  })
  await type('000000')
  expect((await screen.findByRole('alert')).textContent).toBe('That code isn’t right. 4 tries left.')
  for (const b of boxes()) {
    expect(b.getAttribute('aria-invalid')).toBe('true')
    expect(b.value).toBe('')
  }
  expect(document.activeElement).toBe(box(1))

  await type('4')
  expect(screen.queryByRole('alert')).toBeNull() // correcting it, the error goes
  expect(codeCalls(calls)).toHaveLength(1)
  await type('481203')
  expect((await screen.findByRole('alert')).textContent).toBe('That code isn’t right. 3 tries left.')
  expect(codeCalls(calls).map((c) => (c.body as { code: string }).code)).toEqual(['000000', '481203'])
})

test('too many tries clears the boxes and offers a new code at once', async () => {
  const { calls } = await toCodeScreen({ 'POST /auth/sign-in/code': codeError('sign_in_code_spent') })
  await type('000000')
  expect((await screen.findByRole('alert')).textContent).toBe('Too many wrong codes. Send a new one.')
  for (const b of boxes()) {
    expect(b.value).toBe('')
    expect(b.disabled).toBe(true)
  }
  expect((screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement).disabled).toBe(true)

  const resend = screen.getByRole('button', { name: 'Send a new code' }) as HTMLButtonElement
  expect(resend.disabled).toBe(false) // no cooldown once the code is spent
  await act(async () => fireEvent.click(resend))
  await screen.findByText('Sent. The newest code is the one to use.')
  expect(calls.filter((c) => c.path === '/auth/sign-in')).toHaveLength(2)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(box(1).disabled).toBe(false)
})

test('an expired code says so and offers a new one', async () => {
  await toCodeScreen({ 'POST /auth/sign-in/code': codeError('sign_in_code_expired') })
  await type('481203')
  expect((await screen.findByRole('alert')).textContent).toBe('That code has expired. Send a new one.')
  expect((screen.getByRole('button', { name: 'Send a new code' }) as HTMLButtonElement).disabled).toBe(false)
})

test('too many codes tried from here says how long to wait', async () => {
  await toCodeScreen({
    'POST /auth/sign-in/code': {
      status: 429,
      body: { error: { code: 'rate_limited', message: 'too many', details: { limit: 'sign-in codes', retry_after: 90 } } },
    },
  })
  await type('481203')
  expect((await screen.findByRole('alert')).textContent).toBe('Too many codes were tried. Try again in 2 minutes.')
})

test('a new code can be sent once the cooldown has counted down', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true }) // real waits still pass, for the screens to load
  await toCodeScreen({})
  const waiting = screen.getByRole('button', { name: 'Send a new code in 1:00' }) as HTMLButtonElement
  expect(waiting.disabled).toBe(true)
  await act(() => vi.advanceTimersByTimeAsync(18_000))
  expect(screen.getByRole('button', { name: 'Send a new code in 0:42' })).toBeDefined()
  await act(() => vi.advanceTimersByTimeAsync(42_000))
  const ready = screen.getByRole('button', { name: 'Send a new code' }) as HTMLButtonElement
  expect(ready.disabled).toBe(false)

  await act(async () => fireEvent.click(ready))
  vi.useRealTimers()
  await screen.findByText('Sent. The newest code is the one to use.')
  expect((screen.getByRole('button', { name: /^Send a new code in / }) as HTMLButtonElement).disabled).toBe(true)
})

/** A window ``wide`` enough for the bowl beside the form (960 px and up), or not. */
function windowWide(wide: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide && query === '(width >= 960px)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

test('sign-in sits between the public header and footer, with a still bowl beside the form and no way in to itself', async () => {
  windowWide(true)
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': SIGNED_OUT })
  render(<RouterProvider router={await routerAt('/sign-in')} />)
  await screen.findByRole('heading', { name: 'Sign in' })
  expect(screen.getByRole('navigation', { name: 'Glassbowl' })).toBeDefined()
  expect(screen.getByRole('contentinfo')).toBeDefined()
  expect(screen.queryByRole('link', { name: 'Start free', hidden: true })).toBeNull()
  // The bowl is decoration: hidden from assistive tech, and drawn on a canvas.
  const bowl = document.querySelector('.auth__stage .bowl')
  expect(bowl?.getAttribute('aria-hidden')).toBe('true')
  expect(bowl?.querySelector('canvas')).not.toBeNull()
})

test('on a narrow window sign-in has no bowl at all, so none is settled behind the form', async () => {
  windowWide(false)
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': SIGNED_OUT })
  render(<RouterProvider router={await routerAt('/sign-in')} />)
  await screen.findByRole('heading', { name: 'Sign in' })
  expect(document.querySelector('.auth__stage, .bowl')).toBeNull()
})

test('signing in with the code keeps the code screen up, its button off, until your events have loaded', async () => {
  const calls = fakeApi({
    'GET /health': HEALTHY,
    'GET /me': SIGNED_OUT,
    'POST /auth/sign-in': { status: 202 },
    'POST /auth/sign-in/code': SIGNED_IN,
    'GET /events': { status: 200, body: [] },
  })
  const { router, finish } = await slowRouterAt('/sign-in', '/events')
  render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  )
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'org@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in code' }))
  await screen.findByRole('heading', { name: 'Check your email' })
  await type('123456')
  await waitFor(() => expect(router.state.navigation.state).toBe('loading'))
  expect(screen.getByRole('heading', { name: 'Check your email' })).toBeDefined()
  expect((screen.getByRole('button', { name: /^Sign in/ }) as HTMLButtonElement).disabled).toBe(true)
  await act(async () => finish())
  await screen.findByRole('heading', { name: 'Your events' })
  expect(router.state.location.pathname).toBe('/events')
  expect(codeCalls(calls)).toHaveLength(1)
})

test('opening sign-in while signed in keeps the form up until your events have loaded', async () => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': SIGNED_IN, 'GET /events': { status: 200, body: [] } })
  const { router, finish } = await slowRouterAt('/sign-in', '/events')
  render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  )
  await waitFor(() => expect(router.state.navigation.state).toBe('loading'))
  expect(screen.getByRole('heading', { name: 'Sign in' })).toBeDefined()
  await act(async () => finish())
  await screen.findByRole('heading', { name: 'Your events' })
  expect(router.state.location.pathname).toBe('/events')
})

test('signing in from the operator invite’s link goes to its event', async () => {
  fakeApi({
    'GET /health': HEALTHY,
    'GET /me': SIGNED_OUT,
    'POST /auth/sign-in': { status: 202 },
    'POST /auth/sign-in/code': SIGNED_IN,
  })
  const router = await routerAt('/sign-in?next=%2Fevents%2Fe1')
  render(<RouterProvider router={router} />)
  const email = (await screen.findByLabelText('Email')) as HTMLInputElement
  expect(email.value).toBe('') // the link never carries the address
  fireEvent.change(email, { target: { value: 'org@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in code' }))
  await screen.findByRole('heading', { name: 'Check your email' })
  await type('481203')
  await waitFor(() => expect(router.state.location.pathname).toBe('/events/e1'))
})

test('arriving signed in with an event as next goes straight to it', async () => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': SIGNED_IN })
  const router = await routerAt('/sign-in?next=/events/e1')
  render(<RouterProvider router={router} />)
  await waitFor(() => expect(router.state.location.pathname).toBe('/events/e1'))
})

test.each([
  'https://evil.example/events/x',
  '//evil.example/events/x',
  '/\\evil.example/events/x',
  '/v/e1',
  '/events/../x',
  '/events\\..\\x',
  'javascript:alert(1)',
])('a next of %s is refused, and sign-in goes to your events', async (next) => {
  fakeApi({ 'GET /health': HEALTHY, 'GET /me': SIGNED_IN, 'GET /events': { status: 200, body: [] } })
  const router = await routerAt(`/sign-in?next=${encodeURIComponent(next)}`)
  render(<RouterProvider router={router} />)
  await screen.findByRole('heading', { name: 'Your events' })
  expect(router.state.location.pathname).toBe('/events')
})
