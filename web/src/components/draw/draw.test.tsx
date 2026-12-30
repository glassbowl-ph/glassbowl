import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { BatchStatusBadge } from './BatchStatusBadge'
import { BatchWinners } from './BatchWinners'
import { BowlCount } from './BowlCount'
import { Countdown } from './Countdown'
import { DrawStatusLine, IllustrationTag } from './DrawStatusLine'

afterEach(cleanup)

test('the countdown shows minutes and seconds, and says when the number is due', () => {
  const { rerender } = render(<Countdown secondsLeft={3.2} size="panel" />)
  expect(screen.getByText('0:04').getAttribute('aria-live')).toBe('off')
  rerender(<Countdown secondsLeft={0} size="stage" />)
  expect(screen.getByText('Arriving now…').className).toBe('countdown countdown--stage countdown--due')
  rerender(<Countdown secondsLeft={-2} size="stage" />)
  expect(screen.getByText('Arriving now…')).toBeDefined()
})

test.each([
  ['drawn', 'Drawn', 'badge--drawn'],
  ['locked', 'Locked in', 'badge--locked'],
  ['aside', 'Set aside', 'badge--aside'],
  ['next', 'Not drawn yet', 'badge--neutral'],
  ['mismatch', 'Doesn’t match', 'badge--void'],
] as const)('a %s batch reads "%s"', (status, label, kind) => {
  render(<BatchStatusBadge status={status} />)
  expect(screen.getByText(label).classList).toContain(kind)
})

test('a drawn batch counts its redraws beside the status, and a detail follows it', () => {
  render(
    <>
      <BatchStatusBadge status="drawn" redraws={2} />
      <BatchStatusBadge status="aside" detail="arrived late" />
      <BatchStatusBadge status="locked" redraws={1} />
    </>,
  )
  expect(screen.getByText('2 redraws').classList).toContain('badge--redraw')
  expect(screen.getByText('Set aside · arrived late')).toBeDefined()
  expect(screen.queryByText('1 redraw')).toBeNull()
})

test('a redrawn entry is struck through before the winner who replaced it', () => {
  render(
    <BatchWinners
      winners={[
        { id: 'GB-0049', replaced: [] },
        { id: 'GB-0122', replaced: ['GB-0017'] },
      ]}
    />,
  )
  const places = screen.getAllByRole('listitem')
  expect(places.map((place) => place.textContent)).toEqual(['GB-0049', 'GB-0017 redrawn, replaced by →GB-0122'])
  expect(screen.getByText('GB-0017').tagName).toBe('S')
})

test('as chips, each place leads with its ball, and a place not landed hides its ID', () => {
  render(
    <BatchWinners
      winners={[
        { id: 'GB-0049', replaced: [] },
        { id: 'GB-0122', replaced: [] },
      ]}
      ball={(index) => <span data-testid={`ball-${index}`} />}
      landed={(index) => index === 0}
    />,
  )
  expect(screen.getByRole('list').classList).toContain('batch-winners--chips')
  expect(screen.getByTestId('ball-1')).toBeDefined()
  const [first, second] = screen.getAllByRole('listitem')
  expect(first.classList).not.toContain('batch-winners__place--pending')
  expect(second.classList).toContain('batch-winners__place--pending')
})

test('the bowl count says who is in the bowl, and who is left out', () => {
  const { rerender } = render(<BowlCount count={{ inBowl: 398, winners: 10, redrawn: 1 }} />)
  expect(screen.getByText('398 in the bowl')).toBeDefined()
  expect(screen.getByText('10 winners and 1 redrawn entry left out')).toBeDefined()
  rerender(<BowlCount count={{ inBowl: 409, winners: 0, redrawn: 0 }} />)
  expect(screen.getByText('409 in the bowl').parentElement?.textContent).toBe('409 in the bowl')
})

test('an illustration\'s status line shows its state, pulses only while live, and can be a live region', () => {
  const { rerender } = render(<DrawStatusLine state="waiting">Locked in</DrawStatusLine>)
  const line = screen.getByText('Locked in').parentElement as HTMLElement
  expect(line.dataset.state).toBe('waiting')
  expect(line.dataset.live).toBeUndefined()
  expect(screen.queryByRole('status')).toBeNull()
  rerender(
    <DrawStatusLine state="number" live status>
      In
    </DrawStatusLine>,
  )
  expect(screen.getByRole('status').dataset.state).toBe('number')
  expect(screen.getByRole('status').dataset.live).toBe('true')
})

test('the illustration tag says it is not a real draw', () => {
  render(<IllustrationTag />)
  expect(screen.getByText('Illustration · not a real draw').className).toBe('illustration-tag')
})
