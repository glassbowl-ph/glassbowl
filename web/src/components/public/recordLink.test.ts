import { expect, test } from 'vitest'

import { recordIdFrom } from './recordLink'

const ID = '3f2b8c1e-9a4d-4e7f-b6c2-1d5e8f9a0b3c'

test.each([
  [`https://glassbowl.app/v/${ID}`, { kind: 'id', id: ID }],
  [`glassbowl.app/v/${ID}`, { kind: 'id', id: ID }],
  [`http://www.glassbowl.app/v/${ID}/`, { kind: 'id', id: ID }],
  [`  HTTPS://Glassbowl.App/v/${ID.toUpperCase()}?ref=qr#round-2  `, { kind: 'id', id: ID }],
  [`https://glassbowl.app/V/${ID}#top`, { kind: 'id', id: ID }],
  [`http://${window.location.host}/v/${ID}`, { kind: 'id', id: ID }],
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
  expect(recordIdFrom(raw)).toEqual(expected)
})
