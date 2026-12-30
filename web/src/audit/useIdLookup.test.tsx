import { act, renderHook } from '@testing-library/react'
import type { FormEvent } from 'react'
import { expect, test } from 'vitest'

import type { PublicEntry } from '../public/publicApi'
import { useIdLookup } from './useIdLookup'

const LIST: PublicEntry[] = [{ id: 'GB-0017', privateHash: '', leafHash: '' }]
const form = { preventDefault: () => {} } as FormEvent

test('an answer for an ID edited while the list was loading is dropped', async () => {
  let finish: (list: PublicEntry[]) => void = () => {}
  const load = () => new Promise<PublicEntry[] | null>((resolve) => (finish = resolve))
  const { result } = renderHook(() => useIdLookup(load, null))

  act(() => result.current.change('GB-0017'))
  let asked: Promise<void> = Promise.resolve()
  act(() => {
    asked = result.current.submit(form)
  })
  act(() => result.current.change('GB-00'))
  await act(async () => {
    finish(LIST)
    await asked
  })

  expect(result.current.answer).toBeNull()
})

test('an answer comes for the ID as it was asked', async () => {
  const { result } = renderHook(() => useIdLookup(async () => LIST, null))
  act(() => result.current.change('gb 17'))
  await act(() => result.current.submit(form))
  expect(result.current.answer).not.toBeNull()
})
