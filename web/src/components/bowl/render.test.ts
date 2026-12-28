import { afterEach, describe, expect, test, vi } from 'vitest'

import tokensCss from '../../styles/tokens.css?raw'
import { BowlPainter, cappedDpr, PALETTE_TOKENS, readPalette } from './render'

const DECLARED = new Set([...tokensCss.matchAll(/^\s*(--[\w-]+):/gm)].map(([, name]) => name))

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe('cappedDpr', () => {
  test('keeps a small canvas at the device ratio, up to 2', () => {
    expect(cappedDpr(1, 400, 300)).toBe(1)
    expect(cappedDpr(1.5, 400, 300)).toBe(1.5)
    expect(cappedDpr(3, 400, 300)).toBe(2)
  })

  test('caps the backing store at 2.5 Mpx', () => {
    const dpr = cappedDpr(2, 1920, 1080)
    expect(dpr).toBeLessThan(2)
    expect(1920 * dpr * (1080 * dpr)).toBeCloseTo(2_500_000, -2)
  })

  test('falls back to 1 for a missing ratio, and copes with an empty canvas', () => {
    expect(cappedDpr(0, 400, 300)).toBe(1)
    expect(cappedDpr(2, 0, 0)).toBe(2)
  })
})

test('every palette token is declared in tokens.css', () => {
  expect(Object.values(PALETTE_TOKENS).filter((token) => !DECLARED.has(token))).toEqual([])
})

test('readPalette returns a colour string for every key, and leaves no probe behind', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const palette = readPalette(host)
  expect(Object.keys(palette).sort()).toEqual(Object.keys(PALETTE_TOKENS).sort())
  for (const colour of Object.values(palette)) expect(typeof colour).toBe('string')
  expect(host.childElementCount).toBe(0)
})

test('there is no painter without a 2D context, as in jsdom', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  expect(BowlPainter.for(document.createElement('canvas'))).toBeNull()
})
