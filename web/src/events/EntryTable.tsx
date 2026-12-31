import type { ReactNode } from 'react'

import { showingLine, useEntrySearch } from '../lib/useEntrySearch'

import { EntrySearchBar } from './EntrySearchBar'

const PAGE = 50

/** The entry list as the draw uses it, searchable by ID or name; once its private columns are
 * deleted (``showNames`` off), by ID, with no Name column. ``actions`` sit beside the search box. */
export function EntryTable({ eventId, showNames, actions }: { eventId: string; showNames: boolean; actions?: ReactNode }) {
  const { query, setQuery, search, page, failed, clear } = useEntrySearch(eventId, PAGE)
  return (
    <EntrySearchBar
      query={query}
      onQuery={setQuery}
      showNames={showNames}
      actions={actions}
      failed={failed}
      noMatch={page?.total === 0 && search !== ''}
      onClear={clear}
    >
      <div className="table" aria-busy={page === null || undefined}>
        <table>
          <caption className="visually-hidden">Entries</caption>
          <thead>
            <tr>
              <th scope="col">ID</th>
              {showNames && <th scope="col">Name</th>}
              <th scope="col">Row in file</th>
            </tr>
          </thead>
          <tbody>
            {page?.entries.map((entry) => (
              <tr key={entry.position}>
                <td className="mono">{entry.id}</td>
                {showNames && <td className="table__text">{entry.label}</td>}
                <td>{entry.row}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="table__footer" aria-live="polite">
          {showingLine(page, search)}
        </p>
      </div>
    </EntrySearchBar>
  )
}
