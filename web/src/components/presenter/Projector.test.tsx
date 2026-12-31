import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { ProjectorWinnerGrid } from './Projector'

const WINNERS = [
  { id: 'GB-0088', label: 'Santos family' },
  { id: 'GB-0242', label: 'Booth 3' },
  { id: 'GB-0019', label: 'K. Tan' },
]

afterEach(cleanup)

test('tiles not landed yet keep their place but are hidden from the accessibility tree', () => {
  const { container } = render(<ProjectorWinnerGrid winners={WINNERS} landed={(i) => i < 1} />)
  expect(screen.getByText('Santos family')).toBeDefined()
  expect(screen.queryByText('Booth 3')).not.toBeNull() // in the DOM, as the lift's target
  expect(screen.getAllByRole('paragraph', { hidden: false }).map((p) => p.textContent)).toEqual([
    'Santos family',
    'GB-0088',
  ])
  expect(container.querySelectorAll('.projector-tile--waiting')).toHaveLength(2)
})

test('every tile shows by default, each with a landed ball, and lifts can find the balls', () => {
  const balls: (Element | null)[] = []
  render(<ProjectorWinnerGrid winners={WINNERS} ballRef={(i) => (element) => void (balls[i] = element)} />)
  expect(screen.getAllByRole('paragraph').map((p) => p.textContent)).toHaveLength(6)
  expect(balls.map((ball) => ball?.className.includes('winner-ball--landed'))).toEqual([true, true, true])
})

test('a redraw’s replacement has a Redraw tag on its ID’s line, with or without a name', () => {
  const { container } = render(
    <ProjectorWinnerGrid winners={[WINNERS[0], { ...WINNERS[1], redraw: true }, { id: 'GB-0301', redraw: true }]} />,
  )
  const tags = [...container.querySelectorAll('.projector-tile__tag')]
  expect(tags.map((tag) => tag.textContent)).toEqual(['Redraw', 'Redraw'])
  expect(tags[0].closest('.projector-tile__id')?.textContent).toBe('GB-0242 Redraw')
  expect(tags[1].closest('.projector-tile__id')?.textContent).toBe('Redraw')
})
