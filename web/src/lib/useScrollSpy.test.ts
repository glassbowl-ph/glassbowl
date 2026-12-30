import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { useScrollSpy } from './useScrollSpy'

const VIEWPORT = 1000
const PAGE = 4000
/** Three parts down the page, at these offsets from its top. */
const OFFSETS = [600, 1400, 3700]

function part(offset: number): Element {
  const element = document.createElement('section')
  element.getBoundingClientRect = () => ({ top: offset - window.scrollY }) as DOMRect
  return element
}

function scrollTo(y: number) {
  window.scrollY = y
  window.dispatchEvent(new Event('scroll'))
  vi.advanceTimersToNextFrame()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  window.innerHeight = VIEWPORT
  window.scrollY = 0
  Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: PAGE })
})

afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(document.documentElement, 'scrollHeight')
})

function spy() {
  const elements = { current: OFFSETS.map(part) }
  const seen: number[] = []
  renderHook(() => useScrollSpy(elements, 0.4, true, (index) => seen.push(index)))
  return seen
}

test('marks the part whose top has passed the reading line, and the first above them all', () => {
  const seen = spy()
  expect(seen).toEqual([0]) // at the top, before any part reaches the line

  act(() => scrollTo(1100)) // the second part's top is at 300, above the line at 400
  expect(seen.at(-1)).toBe(1)
  act(() => scrollTo(1150)) // still the second: nothing new is reported
  expect(seen).toEqual([0, 1])
})

test('a jump to the top or the end marks the first or the last part, not the one before the jump', () => {
  const seen = spy()
  act(() => scrollTo(1100))
  expect(seen.at(-1)).toBe(1)

  act(() => scrollTo(0)) // Home: no part crosses the line on the way, yet the first is marked
  expect(seen.at(-1)).toBe(0)

  act(() => scrollTo(PAGE - VIEWPORT)) // End: the last part never reaches the line, but is marked
  expect(seen.at(-1)).toBe(2)

  act(() => scrollTo(0))
  expect(seen.at(-1)).toBe(0)
})

test('a reading line given in pixels by a function is read afresh on every scroll', () => {
  const elements = { current: OFFSETS.map(part) }
  const seen: number[] = []
  let line = 100
  const readingLine = () => line
  renderHook(() => useScrollSpy(elements, readingLine, true, (index) => seen.push(index)))
  expect(seen).toEqual([0])

  act(() => scrollTo(1350)) // the second part's top is at 50, above the line at 100
  expect(seen.at(-1)).toBe(1)
  line = 20 // the line moves up, past the second part's top: the first is being read again
  act(() => scrollTo(1350))
  expect(seen.at(-1)).toBe(0)
})

test('with a reading band, a part takes over past the upper line and gives way only below the lower one', () => {
  const elements = { current: OFFSETS.map(part) }
  const seen: number[] = []
  const band = { ahead: 0.3, back: 0.7 }
  renderHook(() => useScrollSpy(elements, band, true, (index) => seen.push(index)))
  expect(seen).toEqual([0])

  act(() => scrollTo(1000)) // the second part's top is at 400: past neither line, the first stays
  expect(seen.at(-1)).toBe(0)
  act(() => scrollTo(1150)) // at 250, past the upper line: the second takes over
  expect(seen.at(-1)).toBe(1)
  act(() => scrollTo(1000)) // back up to 400, still above the lower line: the second stays
  expect(seen).toEqual([0, 1])
  act(() => scrollTo(650)) // at 750, below the lower line: the first again
  expect(seen.at(-1)).toBe(0)

  act(() => scrollTo(0))
  act(() => scrollTo(2950)) // a jump far down: the part past the upper line, at once
  expect(seen.at(-1)).toBe(1)
})
