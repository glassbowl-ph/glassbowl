import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { useReducedMotion } from './useReducedMotion'

/** A stand-in for ``matchMedia`` whose answer the test can change, telling its listeners. */
function fakeMotionSetting(reduced: boolean) {
  const listeners = new Set<() => void>()
  const media = {
    get matches() {
      return reduced
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }
  vi.stubGlobal('matchMedia', () => media)
  return {
    change(next: boolean) {
      reduced = next
      listeners.forEach((listener) => listener())
    },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

test('follows the reduced-motion setting, live', () => {
  const setting = fakeMotionSetting(false)
  const { result } = renderHook(() => useReducedMotion())
  expect(result.current).toBe(false)

  act(() => setting.change(true))
  expect(result.current).toBe(true)
})

test('is false where the browser has no matchMedia', () => {
  vi.stubGlobal('matchMedia', undefined)
  const { result } = renderHook(() => useReducedMotion())
  expect(result.current).toBe(false)
})
