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
