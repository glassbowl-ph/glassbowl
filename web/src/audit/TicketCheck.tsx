import { type FormEvent, useId, useState } from 'react'

import { Button } from '../components/ui/Button'
import { SearchField } from '../components/ui/TextField'
import type { PublicEntry } from '../public/publicApi'
import { IdAnswer } from './IdAnswer'
import { answerFor, type EventRecord, type IdAnswerData } from './record'
import { ENTRIES_FAILED } from './useEntries'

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
  const [query, setQuery] = useState('')
  const [answer, setAnswer] = useState<IdAnswerData | string | null>(null)

  const check = async (event: FormEvent) => {
    event.preventDefault()
    if (!query.trim()) return
    const loaded = await load()
    setAnswer(loaded ? answerFor(loaded, query, record) : ENTRIES_FAILED)
  }

  return (
    <form className="audit-ticket" noValidate aria-labelledby={`${id}-title`} onSubmit={(event) => void check(event)}>
      <h2 id={`${id}-title`} className="audit-ticket__title">
        Check your ticket
      </h2>
      <p id={`${id}-hint`} className="audit-ticket__hint">
        Type the ID on your ticket{example ? `, like ${example}` : ''}. Capitals, spaces and leading zeros don’t matter.
      </p>
      <div className="audit-ticket__row">
        <SearchField
          label="Your ticket ID"
          hideLabel
          value={query}
          placeholder={example ?? 'The ID on your ticket'}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          enterKeyHint="search"
          aria-describedby={`${id}-hint`}
          onChange={(event) => {
            setQuery(event.target.value)
            setAnswer(null)
          }}
        />
        {/* Never disabled while the list loads: focus would drop to the page. A second press waits
            for the same load. */}
        <Button type="submit">
          Check
        </Button>
      </div>
      <p className="audit-ticket__answer" role="status">
        {answer && <IdAnswer answer={answer} />}
      </p>
    </form>
  )
}
