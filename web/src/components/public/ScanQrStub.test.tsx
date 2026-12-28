import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { ScanQrStub } from './ScanQrStub'

afterEach(cleanup)

test('the scan stub points to the phone’s own camera', () => {
  const { container } = render(<ScanQrStub />)
  expect(screen.getByText('At the event?')).toBeDefined()
  expect(screen.getByText(/Scan the QR code on the projector with your phone’s camera/)).toBeDefined()
  expect(container.querySelector('[aria-hidden="true"] svg')).not.toBeNull()
})
