import { useCallback, useRef, useState } from 'react'

import { type PublicEntry, publicEntries } from '../public/publicApi'

/** The frozen list's IDs and hashes, loaded once and only when someone asks (Check your ticket,
 * Find your ID, the CSV): a big list is megabytes, and most visitors never need it. */
export function useEntries(eventId: string): {
  /** The list, loading it the first time; ``null`` when it couldn't be loaded. */
  load: () => Promise<PublicEntry[] | null>
  busy: boolean
} {
  const list = useRef<PublicEntry[] | null>(null)
  const pending = useRef<Promise<PublicEntry[] | null> | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (list.current) return list.current
    if (pending.current) return pending.current
    setBusy(true)
    pending.current = publicEntries(eventId)
      .then((loaded) => {
        list.current = loaded
        return loaded
      })
      .catch(() => null)
      .finally(() => {
        pending.current = null
        setBusy(false)
      })
    return pending.current
  }, [eventId])

  return { load, busy }
}

/** What to say when the list couldn't be loaded. */
export const ENTRIES_FAILED = 'The entry list couldn’t be loaded. Check your connection and try again.'
