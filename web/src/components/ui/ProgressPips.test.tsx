import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { type PipState, ProgressPips } from './ProgressPips'

afterEach(cleanup)

test('the pips say in words what they show, and the balls are hidden from screen readers', () => {
  const { container } = render(
    <ProgressPips pips={['drawn', 'drawn', 'aside', 'locked', 'next']} label="2 batches drawn · 1 set aside" />,
  )
  expect(screen.getByText('2 batches drawn · 1 set aside')).toBeDefined()
  const balls = container.querySelector('.pips__balls')
  expect(balls?.getAttribute('aria-hidden')).toBe('true')
  expect([...(balls?.children ?? [])].map((pip) => pip.className)).toEqual([
    'pip pip--drawn',
    'pip pip--drawn',
    'pip pip--aside',
    'pip pip--locked',
    'pip pip--next',
  ])
})

test('at most 12 pips are shown', () => {
  const pips: PipState[] = Array.from({ length: 20 }, () => 'next')
  const { container } = render(<ProgressPips pips={pips} label="20 batches · not started" />)
  expect(container.querySelectorAll('.pip')).toHaveLength(12)
})
