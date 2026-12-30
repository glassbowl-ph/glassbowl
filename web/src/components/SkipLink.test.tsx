import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'

import { PageMain } from './PageMain'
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

test('following the skip link moves focus to the main content, without adding it to the Tab order', () => {
  render(
    <>
      <SkipLink />
      <nav>
        <a href="/pricing">Pricing</a>
      </nav>
      <PageMain>
        <h1>Pricing</h1>
      </PageMain>
    </>,
  )
  const link = screen.getByRole('link', { name: 'Skip to content' })
  link.focus()
  // fireEvent returns false when the default (following the hash) was prevented.
  expect(fireEvent.click(link)).toBe(false)
  const main = screen.getByRole('main')
  expect(document.activeElement).toBe(main)
  expect(main.getAttribute('tabindex')).toBe('-1')
})

test('with no content to jump to, the link is followed as a plain link', () => {
  render(<SkipLink target="nowhere" />)
  expect(fireEvent.click(screen.getByRole('link', { name: 'Skip to content' }))).toBe(true)
})
