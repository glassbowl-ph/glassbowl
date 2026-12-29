import { expect, test } from 'vitest'

import { displayUrl, recordIdFrom } from './recordLink'

const ID = '3f2b8c1e-9a4d-4e7f-b6c2-1d5e8f9a0b3c'

/** Where the app is running in these cases: a preview deploy. */
const HERE = 'preview.glassbowl.pages.dev'

test.each([
  [`https://glassbowl.app/v/${ID}`, { kind: 'id', id: ID }],
  [`glassbowl.app/v/${ID}`, { kind: 'id', id: ID }],
  [`http://www.glassbowl.app/v/${ID}/`, { kind: 'id', id: ID }],
  [`  HTTPS://Glassbowl.App/v/${ID.toUpperCase()}?ref=qr#round-2  `, { kind: 'id', id: ID }],
  [`https://glassbowl.app/V/${ID}#top`, { kind: 'id', id: ID }],
  [`http://${HERE}/v/${ID}`, { kind: 'id', id: ID }],
  [`localhost:5173/v/${ID}`, { kind: 'not-a-link' }],
  ['', { kind: 'empty' }],
  ['   ', { kind: 'empty' }],
  ['spring-fair', { kind: 'not-a-link' }],
  [ID, { kind: 'not-a-link' }],
  [`https://example.com/v/${ID}`, { kind: 'not-a-link' }],
  [`https://glassbowl.app.example.com/v/${ID}`, { kind: 'not-a-link' }],
  [`https://glassbowl.app/events/${ID}`, { kind: 'not-a-link' }],
  [`https://glassbowl.app/v/${ID}/extra`, { kind: 'not-a-link' }],
  ['https://glassbowl.app/pricing', { kind: 'not-a-link' }],
  ['https://glassbowl.app/v/', { kind: 'bad-id' }],
  ['https://glassbowl.app/v/spring-fair', { kind: 'bad-id' }],
  [`https://glassbowl.app/v/${ID.slice(0, 20)}`, { kind: 'bad-id' }],
  [`https://glassbowl.app/v/${ID.replaceAll('-', '')}`, { kind: 'bad-id' }],
])('%j is %j', (raw, expected) => {
  expect(recordIdFrom(raw, HERE)).toEqual(expected)
})

test('a link to wherever the app is running counts, whatever its case', () => {
  expect(recordIdFrom(`localhost:5173/v/${ID}`, 'LocalHost:5173')).toEqual({ kind: 'id', id: ID })
})

test('the address as the projector prints it: host and path, no scheme', () => {
  expect(displayUrl(`https://glassbowl.app/v/${ID}`)).toBe(`glassbowl.app/v/${ID}`)
  expect(displayUrl('http://localhost:5173/v/e1')).toBe('localhost:5173/v/e1')
})
