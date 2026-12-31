import { Link } from 'react-router'

import { ApiError } from '../api'
import { isEventNotFound, messageOf } from '../lib/errorMessages'
import { eventsPath } from '../paths'
import { usePageTitle } from '../seo/title'
import { AppErrorPage } from './PageStatus'
import { MissedBall } from './public/MissedBall'
import { StillBowl } from './public/StillBowl'
import { Button } from './ui/Button'
import { buttonClass } from './ui/buttonClass'

// The event pages' error states live here, not in PageStatus.tsx, because they show the bowl and
// PageStatus.tsx is in the entry chunk, which must never download it (routeChunks.ts).

/** Screen 2.8: an event this account can't open. Tenancy shows as not found, so it never says
 * whether the event exists. Said once: the heading, then why it may be so. */
export function EventUnavailable({ sample = false }: { sample?: boolean }) {
  return (
    <AppErrorPage
      eyebrow="Error 404"
      heading="This event isn’t available"
      figure={<MissedBall />}
      sample={sample}
      action={
        <Link to={eventsPath} className={buttonClass('secondary')}>
          Go to your events
        </Link>
      }
    >
      Its organiser may have deleted it, or your account isn’t one of its owners or operators. Public draw records stay open at
      their link.
    </AppErrorPage>
  )
}

/** The console's state once its operator can't open the event any more: the owner removed them,
 * or the event was closed. Replaces the whole console, so nothing on it stays live. ``owner`` is
 * the owner's address, read with the event (it can't be asked for afterwards), or ``null``. */
export function RemovedFromEvent({ event, owner, sample = false }: { event: string; owner: string | null; sample?: boolean }) {
  return (
    <AppErrorPage
      heading={`You’re no longer on ${event}`}
      figure={<MissedBall />}
      sample={sample}
      action={
        <Link to={eventsPath} className={buttonClass('secondary')}>
          Go to your events
        </Link>
      }
    >
      The owner removed you, or the event was closed. Ask {owner ?? 'the event’s owner'} if that’s a mistake.
    </AppErrorPage>
  )
}

/** The support reference the server gave a 500 (``details.reference``), if any. */
function referenceOf(error: unknown): string | null {
  if (!(error instanceof ApiError) || typeof error.details !== 'object' || error.details === null) return null
  const reference = (error.details as { reference?: unknown }).reference
  return typeof reference === 'string' ? reference : null
}

/** Screen 2.9: the server failed. Draws are safe, so it says so, and shows the reference for
 * support. */
export function SomethingWentWrong({ error, onRetry, sample = false }: { error: unknown; onRetry?: () => void; sample?: boolean }) {
  const reference = referenceOf(error)
  return (
    <AppErrorPage
      eyebrow={error instanceof ApiError ? `Error ${error.status}` : undefined}
      heading="Something went wrong on our side"
      figure={<StillBowl />}
      sample={sample}
      action={
        <>
          <Button variant="secondary" onClick={onRetry ?? (() => window.location.reload())}>
            Try again
          </Button>
          {reference && <p className="mono muted">Reference: {reference}</p>}
        </>
      }
    >
      Nothing about your draws has changed: every lock-in and result is saved. Try again in a moment.
    </AppErrorPage>
  )
}

const isServerFailure = (error: unknown) => error instanceof ApiError && error.status >= 500

/** The tab's title for each of ``EventLoadFailed``'s states. */
function failureTitle(error: unknown): string {
  if (isEventNotFound(error)) return 'Not available'
  return isServerFailure(error) ? 'Something went wrong' : 'Didn’t load'
}

/** What a page shows when its event didn't load: not found becomes 2.8, a server failure 2.9,
 * anything else (a dropped connection, say) the reason in plain words with Try again. It titles
 * the tab itself, so the page that renders it must not call ``usePageTitle`` in this state. */
export function EventLoadFailed({ error }: { error: unknown }) {
  usePageTitle(failureTitle(error))
  if (isEventNotFound(error)) return <EventUnavailable />
  if (isServerFailure(error)) return <SomethingWentWrong error={error} />
  return (
    <AppErrorPage
      heading="This didn’t load"
      action={
        <Button variant="secondary" onClick={() => window.location.reload()}>
          Try again
        </Button>
      }
    >
      {messageOf(error)} Nothing about your draws has changed.
    </AppErrorPage>
  )
}
