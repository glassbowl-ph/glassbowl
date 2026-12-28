import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { usePageVisible } from './usePageVisible'

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  document.dispatchEvent(new Event('visibilitychange'))
}

afterEach(() => {
  Reflect.deleteProperty(document, 'hidden')
})

test('follows the tab being hidden and shown again', () => {
  const { result } = renderHook(() => usePageVisible())
  expect(result.current).toBe(true)

  act(() => setHidden(true))
  expect(result.current).toBe(false)

  act(() => setHidden(false))
  expect(result.current).toBe(true)
})
