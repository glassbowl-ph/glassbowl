import type { Ref } from 'react'

import { Skeleton } from '../components/PageStatus'
import { Button } from '../components/ui/Button'

/** The record's eyebrow and title. Until the details arrive (``name`` null) the title keeps its
 * accessible name, "Raffle record", over a placeholder. Focusable from script only, so Try again
 * can move focus to it once the details load. ``as="h2"`` for a catalogue sample (/design). */
export function RecordTitle({ name, as: Heading = 'h1', ref }: { name: string | null; as?: 'h1' | 'h2'; ref?: Ref<HTMLHeadingElement> }) {
  return (
    <>
      <p className="page-eyebrow">Public record</p>
      <Heading ref={ref} className="hero audit-title" tabIndex={-1}>
        {name ?? (
          <>
            <span className="visually-hidden">Raffle record</span>
            <Skeleton width="60%" height={48} />
          </>
        )}
      </Heading>
    </>
  )
}

/** "Check your ticket" in its shape while the record's details load: its card, title, hint and
 * the field with its button, as placeholders, so the page doesn't jump when the form arrives. */
export function TicketCheckLoading() {
  return (
    <div className="surface-card audit-ticket" aria-busy="true" aria-label="Loading the ticket check">
      <Skeleton width={180} height={22} />
      <div className="audit-ticket__hint">
        <Skeleton width="80%" height={14} />
      </div>
      <div className="audit-ticket__row">
        <Skeleton width="100%" height={44} />
        <Skeleton width={88} height={44} />
      </div>
    </div>
  )
}

/** The record's details failed to load: ``retry`` asks once more, and ``retrying`` is true while
 * that request is out. */
export type DetailsRetry = { retry: () => void; retrying: boolean }

/** The record's details (its name, the ticket check, the entry list) failed to load, while the
 * rest of it shows. They're asked for again when the record moves or the connection returns, and
 * when Try again is pressed; nothing retries on a timer. In the status region: while a press's
 * request is out it says so, and a failure puts the note back, so each one is announced. */
export function DetailsFailed({ retry, retrying }: DetailsRetry) {
  return (
    <div className="audit-status__note audit-status__failed">
      <p>{retrying ? 'Trying again…' : 'Some of this record didn’t load.'}</p>
      {/* aria-disabled, not disabled, so focus stays on it while the request is out. */}
      <Button variant="secondary" size="small" aria-disabled={retrying || undefined} onClick={retrying ? undefined : retry}>
        Try again
      </Button>
    </div>
  )
}
