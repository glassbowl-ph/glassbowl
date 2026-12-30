import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { usePublicState } from './usePublicState'

let versionAsks = 0

beforeEach(() => {
  vi.useFakeTimers()
  versionAsks = 0
  // The version never moves: 304 every time.
  vi.stubGlobal('fetch', async (url: string) => {
    if (String(url).endsWith('/version')) versionAsks += 1
    return new Response(null, { status: 304 })
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function settle(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

test('a poke asks at once and then quickly for a moment; a countdown starting only asks at once', async () => {
  const { result } = renderHook(() => usePublicState('e1'))
  await settle(100) // the first ask
  const before = versionAsks

  act(() => result.current.setFast(true))
  await settle(1400)
  const afterCountdown = versionAsks - before
  expect(afterCountdown).toBe(1) // at once, then the usual 1.5 s pace

  const beforePoke = versionAsks
  act(() => result.current.poke())
  await settle(1400)
  expect(versionAsks - beforePoke).toBeGreaterThanOrEqual(4) // at once, then every 250 ms
})
