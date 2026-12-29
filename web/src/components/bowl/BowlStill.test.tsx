import { cleanup, render } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, expect, test } from 'vitest'

import { BowlStill } from './BowlStill'

afterEach(cleanup)

test('the still bowl is decoration with off-white balls resting in it: no canvas and no gold', () => {
  const { container } = render(<BowlStill size={96} />)

  const svg = container.querySelector('svg')
  expect(svg?.getAttribute('aria-hidden')).toBe('true')
  expect(svg?.getAttribute('width')).toBe('96')
  expect(container.querySelectorAll('.bowl-still__ball').length).toBeGreaterThan(20)
  expect(container.querySelector('canvas')).toBeNull()
  expect(container.innerHTML).not.toMatch(/gold/)
})

test('its markup is the same on every render, so the pre-rendered page hydrates unchanged', () => {
  expect(renderToString(<BowlStill />)).toBe(renderToString(<BowlStill />))
  expect(renderToString(<BowlStill />)).not.toContain('style=')
})
