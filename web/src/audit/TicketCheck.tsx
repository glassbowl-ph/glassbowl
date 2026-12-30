import { useId, useRef } from 'react'

import { Button } from '../components/ui/Button'
import { SearchField } from '../components/ui/TextField'
import type { PublicEntry } from '../public/publicApi'
import { IdAnswerStatus } from './IdAnswer'
import type { EventRecord } from './record'
import { useIdLookup } from './useIdLookup'

/** "Check your ticket", right under the record's title (review M3): most visitors want to know
 * whether they won before whether it was fair. Forgiving about capitals, spaces and leading zeros.
 * The example is the first ID on this event's entry list (each event has its own format, and the
 * first is never a winner's by design of the example, not of the draw), shown once the list has
 * loaded. The list (megabytes, for a big event) starts loading when the person shows intent: the
 * field gets focus, or Check is pressed. Focus asks once: after a failed load only Check tries again. */
export function TicketCheck({ record, example, load }: {
  record: EventRecord | null
  /** The entry list's first ID, to show the format; none until the list has loaded. */
  example: string | null
  load: () => Promise<PublicEntry[] | null>
}) {
  const id = useId()
  const lookup = useIdLookup(load, record)
  // The same single-flight load the lookup waits on; a second call joins it.
  const warmed = useRef(false)
  const warm = () => {
    if (warmed.current) return
    warmed.current = true
    void load()
  }

  return (
    <form className="surface-card audit-ticket" noValidate aria-labelledby={`${id}-title`} onSubmit={(event) => void lookup.submit(event)}>
      <h2 id={`${id}-title`} className="heading-3 audit-ticket__title">
        Check your ticket
      </h2>
      <p id={`${id}-hint`} className="audit-ticket__hint">
        Type the ID on your ticket{example ? `, like ${example}` : ''}. Capitals, spaces and leading zeros don’t matter.
      </p>
      <div className="audit-ticket__row" onFocus={warm}>
        <SearchField
          label="Your ticket ID"
          hideLabel
          value={lookup.query}
          // Short enough for a phone's field; the hint above says where the ID is.
          placeholder={example ?? 'Ticket ID'}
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
