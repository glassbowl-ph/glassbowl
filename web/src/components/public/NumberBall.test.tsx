import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { NumberBall } from './NumberBall'

afterEach(cleanup)

test('a number ball shows its number, hidden from assistive tech, in its size', () => {
  const { container } = render(<NumberBall n={3} size="large" />)
  const ball = container.firstElementChild as HTMLElement
  expect(ball.textContent).toBe('3')
  expect(ball.getAttribute('aria-hidden')).toBe('true')
  expect(ball.className).toBe('number-ball number-ball--large')
})

test('a number ball defaults to medium and rings itself when current', () => {
  const { container } = render(<NumberBall n={1} current />)
  expect((container.firstElementChild as HTMLElement).className).toBe('number-ball number-ball--medium number-ball--current')
})
