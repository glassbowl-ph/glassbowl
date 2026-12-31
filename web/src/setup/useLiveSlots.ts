import { useEffect, useState } from 'react'

import { liveSlots, type LiveSlots } from '../api'

/** The account's own Free live events, read once from ``GET /me`` when ``enabled`` (on request, never on a
 * timer). ``null`` until then, while it loads, or if it doesn't: it's only a note, so a failure shows none. */
export function useLiveSlots(enabled: boolean): LiveSlots | null {
  const [slots, setSlots] = useState<LiveSlots | null>(null)
  useEffect(() => {
    if (!enabled) return
    let current = true
    liveSlots()
      .then((read) => current && setSlots(read))
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [enabled])
  return enabled ? slots : null
}

/** Whether every one of Free's live slots is taken, so no other free event can be locked. */
export const slotsFull = (slots: LiveSlots) => slots.others.length >= slots.cap
