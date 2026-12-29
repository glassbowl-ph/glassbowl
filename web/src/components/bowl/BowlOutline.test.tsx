import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { BowlOutline } from './BowlOutline'

afterEach(cleanup)

test('the empty bowl is decoration: hidden from assistive tech, and drawn without any ball', () => {
  const { container } = render(<BowlOutline size={64} />)

  const svg = container.querySelector('svg')
  expect(svg?.getAttribute('aria-hidden')).toBe('true')
  expect(svg?.getAttribute('width')).toBe('64')
  expect(container.querySelector('circle')).toBeNull()
})
