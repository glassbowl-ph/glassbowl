import { useCallback, useRef, useState } from 'react'

import { type PublicEntry, publicEntries } from '../public/publicApi'
import type { IdAnswerData } from './record'

/** The list's first and last IDs, once it has loaded. */
export type IdRange = { first: string; last: string }

/** The frozen list's IDs and hashes, loaded once and only when someone asks (Check your ticket,
 * Find your ID, the CSV): a big list is megabytes, and most visitors never need it. A second ask
 * while it loads waits for the same load, so the buttons never need disabling (which would drop
 * their focus). */
export function useEntries(eventId: string): {
  /** The list, loading it the first time; ``null`` when it couldn't be loaded. */
  load: () => Promise<PublicEntry[] | null>
  /** What only the loaded list can say: its first and last IDs; ``null`` before it loads (or when
   * it is empty). */
  range: IdRange | null
} {
  const list = useRef<PublicEntry[] | null>(null)
  const pending = useRef<Promise<PublicEntry[] | null> | null>(null)
  const [range, setRange] = useState<IdRange | null>(null)

  const load = useCallback(async () => {
    if (list.current) return list.current
    if (pending.current) return pending.current
    pending.current = publicEntries(eventId)
      .then((entries) => {
        list.current = entries
        const first = entries[0]?.id
        const last = entries.at(-1)?.id
        setRange(first && last ? { first, last } : null)
        return entries
      })
      .catch(() => null)
      .finally(() => {
        pending.current = null
      })
    return pending.current
  }, [eventId])

  return { load, range }
}

/** What to say when the list couldn't be loaded. */
export const ENTRIES_FAILED: IdAnswerData = {
  won: false,
  text: 'The entry list couldn’t be loaded. Check your connection and try again.',
}
