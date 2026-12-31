import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { StillBowl } from './StillBowl'

afterEach(cleanup)

test('the still bowl is a small decorative bowl, with no ball and no caption by default', () => {
  const { container } = render(<StillBowl />)
  const bowl = container.querySelector('.bowl')
  expect(bowl?.classList.contains('bowl--mark')).toBe(true)
  expect(bowl?.getAttribute('aria-hidden')).toBe('true')
  expect(container.querySelector('.winner-ball')).toBeNull()
  expect(container.querySelector('figcaption')).toBeNull()
})

test('the still bowl shows a caption when given one', () => {
  render(<StillBowl caption="Back in a moment." />)
  expect(screen.getByText('Back in a moment.').tagName).toBe('FIGCAPTION')
})
