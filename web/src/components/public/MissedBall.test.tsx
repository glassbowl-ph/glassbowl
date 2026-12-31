import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { MissedBall } from './MissedBall'

afterEach(cleanup)

test('the 404 picture is a still small bowl and one landed gold ball, captioned in words', () => {
  const { container } = render(<MissedBall />)
  expect(screen.getByText('This one missed the bowl.').tagName).toBe('FIGCAPTION')
  const bowl = container.querySelector('.bowl')
  expect(bowl?.classList.contains('bowl--mark')).toBe(true)
  expect(bowl?.getAttribute('aria-hidden')).toBe('true')
  const ball = container.querySelector('.winner-ball')
  expect(ball?.classList.contains('winner-ball--landed')).toBe(true)
  expect(ball?.getAttribute('aria-hidden')).toBe('true')
})

test('the 404 picture takes another caption', () => {
  render(<MissedBall caption="This operator missed the bowl." />)
  expect(screen.getByText('This operator missed the bowl.').tagName).toBe('FIGCAPTION')
})
