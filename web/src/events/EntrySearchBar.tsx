import { type ReactNode, useRef } from 'react'

import { Button } from '../components/ui/Button'
import { SearchField } from '../components/ui/TextField'

/** The search box above an entry list (``actions`` sit beside it), then the list itself, or the
 * "didn't load" alert when ``failed``. Without ``showNames`` (they were deleted), it searches by ID only. When a
 * search finds nothing (``noMatch``), Clear search after the list empties it and puts focus back in the box. */
export function EntrySearchBar({
  query,
  onQuery,
  showNames,
  actions,
  failed,
  noMatch = false,
  onClear,
  children,
}: {
  query: string
  onQuery: (query: string) => void
  showNames: boolean
  actions?: ReactNode
  failed: boolean
  noMatch?: boolean
  onClear?: () => void
  children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const clear = () => {
    onClear?.()
    box.current?.querySelector('input')?.focus()
  }
  return (
    <>
      <div className="entry-actions">
        <div ref={box} className="entry-actions__search">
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
        <>
          {children}
          {noMatch && onClear && (
            <div>
              <Button variant="secondary" size="small" onClick={clear}>
                Clear search
              </Button>
            </div>
          )}
        </>
      )}
    </>
  )
}
