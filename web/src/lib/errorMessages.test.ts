import { describe, expect, test } from 'vitest'

import { ApiError } from '../api'
import { isEventNotFound } from './errorMessages'

describe('isEventNotFound', () => {
  test.each([404, 422])('a %i means there is no such event to show', (status) => {
    expect(isEventNotFound(new ApiError(status, 'x', 'x'))).toBe(true)
  })

  test.each([403, 500])('a %i is something else', (status) => {
    expect(isEventNotFound(new ApiError(status, 'x', 'x'))).toBe(false)
  })

  test('an error that is not the API’s is something else', () => {
    expect(isEventNotFound(new TypeError('Failed to fetch'))).toBe(false)
  })
})
