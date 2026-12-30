import { Skeleton } from '../components/PageStatus'
import { Button } from '../components/ui/Button'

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

/** The record's details (its name, the ticket check, the entry list) failed to load, while the
 * rest of it shows. They're asked for again when the record moves or the connection returns, and
 * when Try again is pressed; nothing retries on a timer. */
export function DetailsFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="audit-status__note audit-status__failed">
      <p>Some of this record didn’t load.</p>
      <Button variant="secondary" size="small" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}
