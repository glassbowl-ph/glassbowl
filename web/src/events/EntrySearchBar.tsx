import type { ReactNode } from 'react'

import { SearchField } from '../components/ui/TextField'

/** The search box above an entry list (``actions`` sit beside it), then the list itself, or the
 * "didn't load" alert when ``failed``. Without ``showNames`` (they were deleted), it searches by ID only. */
export function EntrySearchBar({
  query,
  onQuery,
  showNames,
  actions,
  failed,
  children,
}: {
  query: string
  onQuery: (query: string) => void
  showNames: boolean
  actions?: ReactNode
  failed: boolean
  children: ReactNode
}) {
  return (
    <>
      <div className="entry-actions">
        <div className="entry-actions__search">
          <SearchField
            label="Search entries"
            hideLabel
            placeholder={showNames ? 'Search by ID or name' : 'Search by ID'}
            value={query}
            onChange={(change) => onQuery(change.target.value)}
          />
        </div>
        {actions}
      </div>
      {failed ? (
        <p role="alert" className="alert">
          The entries didn’t load. Reload the page to try again.
        </p>
      ) : (
        children
      )}
    </>
  )
}
