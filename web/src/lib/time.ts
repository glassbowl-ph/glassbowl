import { useEffect, useState } from 'react'

/** The current time, ticking every second while ``active``. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const tick = () => setNow(Date.now())
    const first = setTimeout(tick, 0) // catch up now, not a second late
    const timer = setInterval(tick, 1000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [active])
  return now
}

/** Seconds as "0:09". */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}


/** Whether the time ``at`` (ms since the epoch, by a clock ``skew`` ms ahead of this one) has come:
 * one timer, no ticking. ``null``: never. */
export function useDue(at: number | null, skew = 0): boolean {
  // Times already past when the page opened are due from the first render; later ones, by the timer.
  const [opened] = useState(() => Date.now())
  const [came, setCame] = useState<number | null>(null)
  useEffect(() => {
    if (at === null) return
    const wait = at - skew - Date.now()
    // Beyond setTimeout's reach (weeks away): not due while the page is open.
    if (wait > MAX_TIMEOUT_MS) return
    const timer = setTimeout(() => setCame(at), Math.max(0, wait))
    return () => clearTimeout(timer)
  }, [at, skew])
  return at !== null && (came === at || at <= opened + skew)
}

/** setTimeout's longest wait (about 24.8 days); a longer one would fire at once. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1

/** The seconds left until ``at`` (as ``useDue``), ticking every second until then; 0 once due. */
export function useSecondsLeft(at: number, skew = 0): number {
  const due = useDue(at, skew)
  const now = useNow(!due)
  return due ? 0 : Math.max(0, (at - skew - now) / 1000)
}
