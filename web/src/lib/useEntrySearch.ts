import { useEffect, useState } from 'react'

import { type EntryPage, listEntries } from '../api'

import { formatCount } from './counts'

const TYPING_PAUSE_MS = 250

/** The first ``limit`` entries of an event's list matching what's typed (by ID or name), asked
 * for once typing pauses. ``page`` is ``null`` until the first answer. */
export function useEntrySearch(eventId: string, limit: number) {
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState<EntryPage | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), TYPING_PAUSE_MS)
    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    let current = true
    listEntries(eventId, { limit, q: search })
      .then((found) => {
        if (!current) return
        setPage(found)
        setFailed(false)
      })
      .catch(() => current && setFailed(true))
    return () => {
      current = false
    }
  }, [eventId, limit, search])

  /** Empties the search at once, without waiting for a typing pause. */
  const clear = () => {
    setQuery('')
    setSearch('')
  }

  return { query, setQuery, search, page, failed, clear }
}

/** "Showing 12 of 386 · search to find the rest", or why nothing shows. */
export function showingLine(page: EntryPage | null, search: string): string {
  if (page === null) return 'Loading…'
  if (page.total === 0) return search ? `No entries match “${search}”.` : 'No entries yet.'
  const rest = page.entries.length < page.total ? ' · search to find the rest' : ''
  return `Showing ${formatCount(page.entries.length)} of ${formatCount(page.total)}${search ? ` matching “${search}”` : ''}${rest}`
}
