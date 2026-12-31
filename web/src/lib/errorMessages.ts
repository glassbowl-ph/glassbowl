import { ApiError } from '../api'

/** The draw engine's own text, its code in capitals ("POOL_TOO_SMALL: …"): an older server sent it
 * for a refused draw, and no code is ever shown. */
const ENGINE_CODE = /\b[A-Z]+(?:_[A-Z]+)+:/

/** What to tell the organiser when a call fails: the API's own message, or a network note. */
export function messageOf(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'http_error') return 'Something went wrong on our side. Try again in a moment.'
    if (error.code === 'draw_rule' && ENGINE_CODE.test(error.message)) {
      return 'The draw can’t go ahead as things stand. Reload to see the latest.'
    }
    const text = error.message.trim()
    // An address starting the message stays as it is: "Cy@example.org" isn't how it's written.
    const startsWithEmail = /^\S+@/.test(text)
    const sentence = startsWithEmail ? text : text.charAt(0).toUpperCase() + text.slice(1)
    return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`
  }
  return 'The server couldn’t be reached. Check your connection and try again.'
}

/** The error for one form field, when the API named it. */
export const fieldError = (error: unknown, field: string) =>
  error instanceof ApiError ? error.field(field) : undefined

/** Whether loading an event failed because there is no such event to show: a 404, or a 422 for
 * an address whose ID isn't one (``/events/not-a-uuid``), whose validation message no page shows. */
export function isEventNotFound(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 422)
}

/** Whether a call on an event was refused because this account can't act on it (any more): a
 * 403, or a 404, which is how the API hides another tenant's event (and a removed operator's). */
export function isAccessRefused(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.status === 404)
}
