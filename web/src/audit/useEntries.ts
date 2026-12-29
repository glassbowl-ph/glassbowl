import { useCallback, useRef, useState } from 'react'

import { type PublicEntry, publicEntries } from '../public/publicApi'

/** The frozen list's IDs and hashes, loaded once and only when someone asks (Check your ticket,
 * Find your ID, the CSV): a big list is megabytes, and most visitors never need it. A second ask
 * while it loads waits for the same load, so the buttons never need disabling (which would drop
 * their focus). */
export function useEntries(eventId: string): {
  /** The list, loading it the first time; ``null`` when it couldn't be loaded. */
  load: () => Promise<PublicEntry[] | null>
  /** The list once loaded, for what only it can say (its first and last IDs); ``null`` before. */
  loaded: readonly PublicEntry[] | null
} {
  const list = useRef<PublicEntry[] | null>(null)
  const pending = useRef<Promise<PublicEntry[] | null> | null>(null)
  const [loaded, setLoaded] = useState<readonly PublicEntry[] | null>(null)

  const load = useCallback(async () => {
    if (list.current) return list.current
    if (pending.current) return pending.current
    pending.current = publicEntries(eventId)
      .then((entries) => {
        list.current = entries
        setLoaded(entries)
        return entries
      })
      .catch(() => null)
      .finally(() => {
        pending.current = null
      })
    return pending.current
  }, [eventId])

  return { load, loaded }
}

/** What to say when the list couldn't be loaded. */
export const ENTRIES_FAILED = 'The entry list couldn’t be loaded. Check your connection and try again.'
