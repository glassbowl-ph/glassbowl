import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'

import { MoreQuestions } from './MoreQuestions'

afterEach(cleanup)

test('more questions links to the FAQ, placed by its class', () => {
  const { container } = render(<MoreQuestions className="pricing__more" />, { wrapper: MemoryRouter })
  expect(screen.getByRole('link', { name: 'Read the FAQ →' }).getAttribute('href')).toBe('/faq')
  expect(container.firstElementChild?.className).toBe('more-questions pricing__more')
})
