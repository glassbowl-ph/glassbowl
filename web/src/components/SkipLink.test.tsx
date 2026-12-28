import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { SkipLink } from './SkipLink'

afterEach(cleanup)

test('the skip link jumps to the main content, or to the target given', () => {
  render(
    <>
      <SkipLink />
      <SkipLink target="stage" />
    </>,
  )
  const [main, stage] = screen.getAllByRole('link', { name: 'Skip to content' })
  expect(main.getAttribute('href')).toBe('#main')
  expect(stage.getAttribute('href')).toBe('#stage')
})
