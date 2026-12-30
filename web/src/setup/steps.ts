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
