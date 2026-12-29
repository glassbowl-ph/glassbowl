import type { ReactNode } from 'react'

import { SearchField } from '../components/ui/TextField'
import { TicketStub } from '../components/ui/TicketStub'
import { showingLine, useEntrySearch } from '../lib/useEntrySearch'

/** Two columns of six: enough to see the list's shape; search finds the rest. */
const SHOWN = 12

/** The list the draw will use, as ticket stubs: each entry's ID and name, its row in the file on the
 * stub. Searchable by ID or name; ``actions`` sit beside the search box. */
export function EntryStubs({ eventId, actions }: { eventId: string; actions?: ReactNode }) {
  const { query, setQuery, search, page, failed } = useEntrySearch(eventId, SHOWN)
  return (
    <>
      <div className="entry-actions">
        <div className="entry-actions__search">
          <SearchField
            label="Search entries"
            hideLabel
            placeholder="Search by ID or name"
            value={query}
            onChange={(change) => setQuery(change.target.value)}
          />
        </div>
        {actions}
      </div>
      {failed ? (
        <p role="alert" className="alert">
          The entries didn’t load. Reload the page to try again.
        </p>
      ) : (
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
      )}
    </>
  )
}
