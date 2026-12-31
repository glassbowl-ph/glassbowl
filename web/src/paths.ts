/** The app's own paths, as ``routes.tsx`` declares them. */

/** The signed-in start page: your events. ``/`` is the public home page. */
export const eventsPath = '/events'

export const eventPath = (eventId: string) => `/events/${encodeURIComponent(eventId)}`

export const consolePath = (eventId: string) => `${eventPath(eventId)}/console`

/** The presenter window (issue #21). */
export const presenterPath = (eventId: string) => `${eventPath(eventId)}/present`

/** Where public records live: ``/v/<event ID>``. */
export const AUDIT_PREFIX = '/v'

/** The event's public audit page (#22), where anyone can check every draw. */
export const auditPath = (eventId: string) => `${AUDIT_PREFIX}/${encodeURIComponent(eventId)}`

/** Where sign-in goes once signed in: ``next`` (from ``/sign-in?next=…``, as the operator invite
 * links) when it is one of this site's event pages, otherwise your events. Anything else (another
 * site, ``//host``, a path that only climbs out of ``/events/``) is refused, so the link can't be
 * used to send someone elsewhere. */
export function afterSignInPath(next: string | null): string {
  if (!next) return eventsPath
  let url: URL
  try {
    url = new URL(next, window.location.origin)
  } catch {
    return eventsPath
  }
  if (url.origin !== window.location.origin || !url.pathname.startsWith(`${eventsPath}/`)) {
    return eventsPath
  }
  return `${url.pathname}${url.search}${url.hash}`
}
