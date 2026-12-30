import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

import { Receipt, ReceiptChecks, ReceiptRows } from './Receipt'
import { useReceiptPrint } from './useReceiptPrint'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

test('a receipt is a named figure with its head, body and foot', () => {
  render(
    <Receipt label="What a check costs" head={['Check a draw', 'Any plan']} foot={<p>Total: Free</p>}>
      <ReceiptRows rows={[['Re-run every batch', '$0.00']]} />
    </Receipt>,
  )
  const receipt = within(screen.getByRole('figure', { name: 'What a check costs' }))
  expect(receipt.getByText('Check a draw')).toBeDefined()
  expect(receipt.getByText('Any plan')).toBeDefined()
  expect(receipt.getByRole('term').textContent).toBe('Re-run every batch')
  expect(receipt.getByRole('definition').textContent).toBe('$0.00')
  expect(receipt.getByText('Total: Free')).toBeDefined()
})

test('checks are a list of ticked lines', () => {
  render(
    <Receipt label="A check" head={['Event', 'This phone']}>
      <ReceiptChecks lines={['One', 'Two']} />
    </Receipt>,
  )
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['One', 'Two'])
  expect(screen.getByRole('figure').classList.contains('receipt--still')).toBe(true)
})

/** An IntersectionObserver the test drives: ``show()`` scrolls the receipt into view. */
function stubObserver() {
  let notify: (entries: { isIntersecting: boolean }[]) => void = () => {}
  const disconnect = vi.fn()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: typeof notify) {
        notify = callback
      }
      observe() {}
      disconnect = disconnect
    },
  )
  return { show: () => act(() => notify([{ isIntersecting: true }])), disconnect }
}

function Printed() {
  const { ref, print, key, replay } = useReceiptPrint()
  return (
    <>
      <Receipt key={key} ref={ref} print={print} label="A check" head={['Event', 'This phone']}>
        <ReceiptChecks lines={['One']} />
      </Receipt>
      {replay && (
        <button type="button" onClick={replay}>
          Replay
        </button>
      )}
    </>
  )
}

test('a receipt waits out of view, prints once it scrolls in, and prints again on replay', () => {
  const observer = stubObserver()
  render(<Printed />)
  const figure = () => screen.getByRole('figure')
  expect(figure().classList.contains('receipt--waiting')).toBe(true)
  observer.show()
  expect(figure().classList.contains('receipt--printing')).toBe(true)
  expect(observer.disconnect).toHaveBeenCalled()
  const before = figure()
  act(() => screen.getByRole('button', { name: 'Replay' }).click())
  expect(figure()).not.toBe(before) // a new element, so the animation starts over
  expect(figure().classList.contains('receipt--printing')).toBe(true)
})

test('with reduced motion every line shows at once, and there is nothing to replay', () => {
  stubObserver()
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce'),
    addEventListener() {},
    removeEventListener() {},
  }))
  render(<Printed />)
  expect(screen.getByRole('figure').classList.contains('receipt--still')).toBe(true)
  expect(screen.queryByRole('button', { name: 'Replay' })).toBeNull()
})

test('a check not run yet keeps its lines, drawn as empty outlines, and a compact receipt says so', () => {
  render(
    <Receipt compact print="blank" label="A check on a phone" head={['Re-run on this phone', 'not run yet']}>
      <ReceiptChecks lines={['Same list']} />
    </Receipt>,
  )
  const figure = screen.getByRole('figure', { name: 'A check on a phone' })
  expect([...figure.classList]).toEqual(['receipt', 'receipt--blank', 'receipt--compact'])
  expect(within(figure).getByRole('listitem').textContent).toBe('Same list')
})
