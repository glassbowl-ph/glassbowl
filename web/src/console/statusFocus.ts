import { useEffect, useRef } from 'react'

/** The id of the draw card's status heading, which takes focus as the batch moves on. */
export const STATUS_HEADING_ID = 'draw-status'

/** When ``key`` changes (a lock-in, the countdown, a reveal), the draw card's status heading takes
 * focus if focus was in the card or lost with the part re-rendered, so keyboard and screen-reader
 * users keep their place. Opening the page moves nothing. Call it where the card's remounts don't
 * reset it (the first batch's card gives way to the drawing one). */
export function useStatusFocus(key: string): void {
  const last = useRef(key)
  useEffect(() => {
    if (last.current === key) return
    last.current = key
    const heading = document.getElementById(STATUS_HEADING_ID)
    const active = document.activeElement
    const lost = active === null || active === document.body
    if (heading && (lost || heading.closest('.draw-card')?.contains(active))) heading.focus()
  }, [key])
}
