import type { ReactNode } from 'react'

import { TicketStub } from '../components/ui/TicketStub'
import { EntrySearchBar } from '../events/EntrySearchBar'
import { showingLine, useEntrySearch } from '../lib/useEntrySearch'

/** Two columns of six: enough to see the list's shape; search finds the rest. */
const SHOWN = 12

/** The list the draw will use, as ticket stubs: each entry's ID and name, its row in the file on the
 * stub. Searchable by ID or name; ``actions`` sit beside the search box. */
export function EntryStubs({ eventId, actions }: { eventId: string; actions?: ReactNode }) {
  const { query, setQuery, search, page, failed, clear } = useEntrySearch(eventId, SHOWN)
  return (
    <EntrySearchBar
      query={query}
      onQuery={setQuery}
      showNames
      actions={actions}
      failed={failed}
      noMatch={page?.total === 0 && search !== ''}
      onClear={clear}
    >
      <div className="entry-stubs" aria-busy={page === null || undefined}>
        <ul className="entry-stubs__list" aria-label="Entries">
          {page?.entries.map((entry) => (
            <TicketStub
              key={entry.position}
              as="li"
              className="entry-stub"
              stub={
                <>
                  <span className="label label--wide faint entry-stub__label">Row</span>
                  <span className="entry-stub__row">{entry.row}</span>
                </>
              }
            >
              <p className="entry-stub__id">{entry.id}</p>
              {entry.label ? (
                <p className="entry-stub__name">{entry.label}</p>
              ) : (
                <p className="entry-stub__name entry-stub__name--none">ID only</p>
              )}
            </TicketStub>
          ))}
        </ul>
        <p className="entry-stubs__showing" aria-live="polite">
          {showingLine(page, search)}
        </p>
      </div>
    </EntrySearchBar>
  )
}
