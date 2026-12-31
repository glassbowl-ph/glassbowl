/** The navigation state the lock step leaves for the event page, which then says the list is locked in. */
export const LOCKED_STATE = { locked: true } as const

export const justLocked = (state: unknown) =>
  typeof state === 'object' && state !== null && (state as { locked?: unknown }).locked === true
