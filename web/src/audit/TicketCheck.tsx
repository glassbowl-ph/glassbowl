import { useId } from 'react'

import { Button } from '../components/ui/Button'
import { SearchField } from '../components/ui/TextField'
import type { PublicEntry } from '../public/publicApi'
import { IdAnswerStatus } from './IdAnswer'
import type { EventRecord } from './record'
import { useIdLookup } from './useIdLookup'

/** "Check your ticket", right under the record's title (review M3): most visitors want to know
 * whether they won before whether it was fair. Forgiving about capitals, spaces and leading zeros.
 * The example is one of this event's own IDs (each event has its own format), once there is one. */
export function TicketCheck({ record, example, load }: {
  record: EventRecord | null
  /** One of this event's IDs, to show the format; none before the first draw. */
  example: string | null
  load: () => Promise<PublicEntry[] | null>
}) {
  const id = useId()
  const lookup = useIdLookup(load, record)

  return (
    <form className="surface-card audit-ticket" noValidate aria-labelledby={`${id}-title`} onSubmit={(event) => void lookup.submit(event)}>
      <h2 id={`${id}-title`} className="heading-3 audit-ticket__title">
        Check your ticket
      </h2>
      <p id={`${id}-hint`} className="audit-ticket__hint">
        Type the ID on your ticket{example ? `, like ${example}` : ''}. Capitals, spaces and leading zeros don’t matter.
      </p>
      <div className="audit-ticket__row">
        <SearchField
          label="Your ticket ID"
          hideLabel
          value={lookup.query}
          placeholder={example ?? 'The ID on your ticket'}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          enterKeyHint="search"
          aria-describedby={`${id}-hint`}
          onChange={(event) => lookup.change(event.target.value)}
        />
        {/* Never disabled while the list loads: focus would drop to the page. A second press waits
            for the same load. */}
        <Button type="submit">
          Check
        </Button>
      </div>
      <IdAnswerStatus answer={lookup.answer} />
    </form>
  )
}
