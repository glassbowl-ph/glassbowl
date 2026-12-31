import { ApiError, getEvent } from '../api'
import { isAccessRefused } from '../lib/errorMessages'

/** Whether this account can still open the event: ``'ok'``; ``'gone'`` (a 403 or 404: removed
 * from it, or the event was closed); ``'signed-out'`` (a 401, which already sends the app to
 * sign-in); or ``'unknown'`` (the check itself failed, say offline). One request, made only when
 * something already went wrong, never on a timer of its own. */
export async function eventAccess(eventId: string): Promise<'ok' | 'gone' | 'signed-out' | 'unknown'> {
  try {
    await getEvent(eventId)
    return 'ok'
  } catch (error) {
    if (isAccessRefused(error)) return 'gone'
    return error instanceof ApiError && error.status === 401 ? 'signed-out' : 'unknown'
  }
}

/** After an action on the event failed: if it was refused with a 403 or 404, which can also mean
 * only that its round or batch isn't there, asks whether the account has lost the event first, and
 * calls ``onGone`` if so; otherwise ``show`` puts the failure up. Waiting for the answer keeps the
 * server's "not found" from flashing up before the removed state replaces the console. */
export function showUnlessGone(error: unknown, eventId: string, onGone: () => void, show: () => void): void {
  if (!isAccessRefused(error)) {
    show()
    return
  }
  void eventAccess(eventId).then((access) => {
    if (access === 'gone') onGone()
    else show()
  })
}
