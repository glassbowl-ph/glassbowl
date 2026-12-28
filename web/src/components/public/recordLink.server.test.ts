// @vitest-environment node
import { expect, test } from 'vitest'

import { recordIdFrom } from './recordLink'

const ID = '3f2b8c1e-9a4d-4e7f-b6c2-1d5e8f9a0b3c'

test('with no window (pre-rendering) only the public site’s links are record links', () => {
  expect(typeof window).toBe('undefined')
  expect(recordIdFrom(`glassbowl.app/v/${ID}`)).toEqual({ kind: 'id', id: ID })
  expect(recordIdFrom(`localhost:5173/v/${ID}`)).toEqual({ kind: 'not-a-link' })
})
