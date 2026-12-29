import { type RefObject, useEffect, useState } from 'react'

/**
 * Whether ``ref``'s element is on screen (at least ``threshold`` of it, as IntersectionObserver
 * counts), kept in step as it scrolls. ``null`` until the browser first says: on the server, before
 * the observer reports, where there's no IntersectionObserver, and while not ``enabled`` (which also
 * stops watching).
 */
export function useOnScreen(
  ref: RefObject<Element | null>,
  { threshold = 0, enabled = true }: { threshold?: number; enabled?: boolean } = {},
): boolean | null {
  const [onScreen, setOnScreen] = useState<boolean | null>(null)
  useEffect(() => {
    const element = ref.current
    if (!enabled || !element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => setOnScreen(entries.at(-1)?.isIntersecting ?? null), { threshold })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, threshold, enabled])
  return onScreen
}
