import { type RefObject, useEffect, useRef } from 'react'

/**
 * Calls ``onEnter(index)`` as each of ``elements`` crosses the reading band ``rootMargin`` (an
 * IntersectionObserver root margin: the band of the screen being read), while ``enabled``. For
 * pages that follow the part being read (the FAQ's index, how it works' stage). Does nothing on
 * the server or without IntersectionObserver.
 */
export function useScrollSpy(
  elements: RefObject<readonly (Element | null)[]>,
  rootMargin: string,
  enabled: boolean,
  onEnter: (index: number) => void,
): void {
  const latest = useRef(onEnter)
  useEffect(() => {
    latest.current = onEnter
  })
  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) latest.current(elements.current.indexOf(entry.target))
        }
      },
      { rootMargin },
    )
    for (const element of elements.current) if (element) observer.observe(element)
    return () => observer.disconnect()
  }, [elements, rootMargin, enabled])
}
