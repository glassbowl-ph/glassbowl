/** The navigation state that tells home an account was just deleted, so it can say so (#139). It
 * travels with the navigation, not in storage, so only that one visit to home shows it. */
export const ACCOUNT_DELETED = { accountDeleted: true } as const

/** Whether a location's ``state`` is ``ACCOUNT_DELETED``. */
export function isAccountDeleted(state: unknown): boolean {
  return typeof state === 'object' && state !== null && 'accountDeleted' in state && state.accountDeleted === true
}
