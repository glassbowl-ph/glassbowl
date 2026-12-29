import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test } from 'vitest'

import { ProjectorWinnerGrid } from '../presenter/Projector'
import { Badge } from './Badge'
import { Button } from './Button'
import { buttonClass } from './buttonClass'
import { BatchResultCard, CountdownCard } from './cards'
import { Dialog } from './Dialog'
import { FingerprintChip } from './FingerprintChip'
import { pastedLines } from './pasted'
import { SegmentedControl } from './SegmentedControl'
import { shortHash } from './shortHash'
import { PasteBox, TextField } from './TextField'

afterEach(cleanup)

const HASH = '9f3a71c0d2e84b6a1f0c5d7e9b3a2c4d6e8f0a1b3c5d7e9f1a2b4c6d8e0fc21e'

test('a button does not submit a form unless asked to', () => {
  render(<Button>Draw</Button>)
  expect(screen.getByRole('button', { name: 'Draw' }).getAttribute('type')).toBe('button')
  expect(buttonClass('danger', 'small')).toBe('button button--danger button--small')
})

test('badges have their default labels, or the one given', () => {
  render(
    <>
      <Badge kind="verified" />
      <Badge kind="pass" />
      <Badge kind="redraw">Redraw · no-show</Badge>
    </>,
  )
  expect(screen.getByText('Verified')).toBeDefined()
  expect(screen.getByText('Event Pass')).toBeDefined()
  expect(screen.getByText('Redraw · no-show').className).toBe('badge badge--redraw')
})

test('a drawn batch and one set aside have their own badges', () => {
  render(
    <>
      <Badge kind="drawn" />
      <Badge kind="aside" />
    </>,
  )
  expect(screen.getByText('Drawn').className).toBe('badge badge--drawn')
  expect(screen.getByText('Set aside').className).toBe('badge badge--aside')
})

test('hashes are shortened, with the whole value in the tooltip', () => {
  expect(shortHash(HASH)).toBe('9f3a71c0…c21e')
  expect(shortHash('abc')).toBe('abc')
  render(<FingerprintChip value={HASH} />)
  expect(screen.getByText('9f3a71c0…c21e').closest('.chip')?.getAttribute('title')).toBe(HASH)
})

test('a field with an error is marked invalid and points at the message', () => {
  render(<TextField label="Public ID column" error="Duplicate IDs in rows 14 and 52." />)
  const input = screen.getByLabelText('Public ID column')
  expect(input.getAttribute('aria-invalid')).toBe('true')
  const message = document.getElementById(input.getAttribute('aria-describedby') ?? '')
  expect(message?.textContent).toBe('Duplicate IDs in rows 14 and 52.')
})

function Paste() {
  const [value, setValue] = useState('a\nb\n\n')
  return (
    <PasteBox label="Paste entries" value={value} onChange={(event) => setValue(event.target.value)} />
  )
}

test('the paste box counts non-blank lines and refuses more than 10', () => {
  expect(pastedLines('a\r\n \nb\n')).toEqual(['a', 'b'])
  render(<Paste />)
  expect(screen.getByText('2 / 10 lines')).toBeDefined()
  const box = screen.getByLabelText('Paste entries')
  fireEvent.change(box, { target: { value: Array.from({ length: 11 }, (_, i) => `E${i}`).join('\n') } })
  expect(screen.getByText('11 / 10 lines')).toBeDefined()
  const alert = screen.getByRole('alert').textContent
  expect(alert).toBe('More than 10 lines: paste up to 10, or upload a file.')
  expect(box.getAttribute('aria-invalid')).toBe('true')
  // The alert doesn't change (and so isn't announced again) as more lines arrive.
  fireEvent.change(box, { target: { value: Array.from({ length: 12 }, (_, i) => `E${i}`).join('\n') } })
  expect(screen.getByRole('alert').textContent).toBe(alert)
})

function Mode() {
  const [mode, setMode] = useState<'batch' | 'one'>('batch')
  return (
    <>
      <SegmentedControl
        label="Reveal mode"
        options={[
          { value: 'batch', label: 'Whole batch' },
          { value: 'one', label: 'One at a time' },
        ]}
        value={mode}
        onChange={setMode}
      />
      <p>mode: {mode}</p>
    </>
  )
}

test('the segmented control is a radio group', () => {
  render(<Mode />)
  expect(screen.getByRole('group', { name: 'Reveal mode' })).toBeDefined()
  expect(screen.getByRole('radio', { name: 'Whole batch' })).toHaveProperty('checked', true)
  fireEvent.click(screen.getByRole('radio', { name: 'One at a time' }))
  expect(screen.getByText('mode: one')).toBeDefined()
})

test('cards show the countdown and the batch in committed order', () => {
  render(
    <>
      <CountdownCard secondsLeft={67.2} detail="Locked in at 14:02:11." />
      <BatchResultCard
        title="Round 2 · Batch 3"
        winners={[{ id: 'GB-0042', label: 'Santos family' }, { id: 'GB-0007' }]}
        fingerprint={HASH}
        randomNumber="12,483,201"
      />
    </>,
  )
  expect(screen.getByText('Drawing in 01:08').closest('[aria-live]')).toBeNull() // no announcement per tick
  expect(screen.getAllByRole('term').map((term) => term.textContent).slice(0, 2)).toEqual([
    'GB-0042',
    'GB-0007',
  ])
})

test('a presenter screen holds at most 10 winners', () => {
  const winners = Array.from({ length: 11 }, (_, i) => ({ id: `GB-${i}` }))
  expect(() => render(<ProjectorWinnerGrid winners={winners.slice(0, 10)} />)).not.toThrow()
  cleanup()
  expect(() => render(<ProjectorWinnerGrid winners={winners} />)).toThrow('at most 10')
})

test('a dialog starts focus on the child marked data-autofocus', () => {
  render(
    <Dialog title="Delete it?" tone="danger" onClose={() => {}}>
      <Button variant="danger">Delete</Button>
      <Button variant="ghost" data-autofocus>
        Cancel
      </Button>
    </Dialog>,
  )
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
})

test('the danger outline is a button variant of its own', () => {
  expect(buttonClass('danger-outline')).toBe('button button--danger-outline')
})
