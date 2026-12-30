import { expect, test } from 'vitest'

import type { PublicEntry } from '../public/publicApi'
import { findEntry } from './record'

const entries = (...ids: string[]): PublicEntry[] => ids.map((id) => ({ id, privateHash: '', leafHash: '' }))

test('a typed ID forgives capitals, spaces, dashes and leading zeros', () => {
  const list = entries('GB-0017', 'GB-0170')
  expect(findEntry(list, 'gb 17')?.id).toBe('GB-0017')
  expect(findEntry(list, 'gb0170')?.id).toBe('GB-0170')
})

test('long numeric IDs keep every digit when matched loosely', () => {
  const list = entries('T-12345678901234567890', 'T-12345678901234567891')
  expect(findEntry(list, 't 12345678901234567891')?.id).toBe('T-12345678901234567891')
  expect(findEntry(list, 't-0012345678901234567890')?.id).toBe('T-12345678901234567890')
})
