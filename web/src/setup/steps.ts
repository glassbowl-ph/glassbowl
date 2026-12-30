import { eventPath } from '../paths'

export const STEPS = [
  { path: 'details', name: 'Event' },
  { path: 'rounds', name: 'Rounds' },
  { path: 'entries', name: 'Entries' },
  { path: 'columns', name: 'Columns' },
  { path: 'check', name: 'Check IDs' },
  { path: 'lock', name: 'Lock in' },
] as const

export type StepPath = (typeof STEPS)[number]['path']

/** A step's place in setup, counting from 1: "step 3 of 6" is ``stepNumber('entries')`` of ``STEPS.length``. */
export const stepNumber = (path: StepPath) => STEPS.findIndex((step) => step.path === path) + 1

export const setupPath = (eventId: string, step: StepPath) =>
  `${eventPath(eventId)}/setup/${step}`

/** How many of the first steps an event already has behind it, from what the server holds: the details once
 * it exists, the rounds once it has one, and everything before the lock once it has a list (an import is only
 * kept once its columns are picked and its IDs pass the checks). */
export function stepsDoneBy(event: { round_count: number }, entries: number): number {
  if (entries > 0) return stepNumber('lock') - 1
  if (event.round_count > 0) return stepNumber('entries') - 1
  return stepNumber('rounds') - 1
}
