import { expect, test } from 'vitest'

import type { EventSummary } from '../api'

import { retentionNote } from './retention'

const event = (fields: Partial<EventSummary>) =>
  ({
    date: '2027-04-12',
    time_zone: 'Asia/Manila',
    retention_days: 30,
    private_deleted_at: null,
    private_deletion_due: '2027-05-12T16:00:00Z',
    ...fields,
  }) as EventSummary

test('the deletion counts from the event’s date when that is what the server counted from', () => {
  expect(retentionNote(event({}))).toBe(
    'Names and other private columns are deleted on 13 May 2027, 30 days after the event. IDs, fingerprints and the record stay.',
  )
})

test('a past date, or changes after it, push the deletion later, and the note says so', () => {
  // Dated 1 Jan 2020, but changed on 23 Dec 2026: the server counts from the change.
  const note = retentionNote(event({ date: '2020-01-01', private_deletion_due: '2027-01-22T16:00:00Z' }))
  expect(note).toBe(
    'Names and other private columns are deleted on 23 January 2027, 30 days after the latest change to the event, which is later than its date; another change moves it. IDs, fingerprints and the record stay.',
  )
})

test('an event with no date counts from its latest change, and the note doesn’t mention a date', () => {
  const note = retentionNote(event({ date: null, private_deletion_due: '2027-01-22T16:00:00Z' }))
  expect(note).toBe(
    'Names and other private columns are deleted on 23 January 2027, 30 days after the latest change to the event; another change moves it. IDs, fingerprints and the record stay.',
  )
})
