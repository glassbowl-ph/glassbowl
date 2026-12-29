import { type RefObject, useEffect, useRef } from 'react'

/** Scrolled to within this many pixels of the page's end counts as the end. */
const END_SLACK_PX = 2

/** Where the reading line is: a fraction of the screen's height from its top, or a function giving
 * it in pixels from the top, read afresh on every update (for a line that follows something on the
 * page, such as the bottom of a pinned illustration). A function must keep its identity between
 * renders, or the hook starts over on each. */
export type ReadingLine = number | (() => number)

/** The part being read: the last of ``elements`` whose top has passed the reading line, the
 * first while none has, and the last once the page is scrolled to its end (a short last part may
 * never reach the line). Null before the page is laid out. */
export function partBeingRead(elements: readonly (Element | null)[], readingLine: ReadingLine): number | null {
  const placed = elements.filter((element): element is Element => element !== null)
  const page = document.documentElement
  if (placed.length === 0 || page.scrollHeight === 0) return null
  if (page.scrollHeight > window.innerHeight && window.scrollY + window.innerHeight >= page.scrollHeight - END_SLACK_PX) {
    return elements.indexOf(placed[placed.length - 1])
  }
  const line = typeof readingLine === 'function' ? readingLine() : window.innerHeight * readingLine
  let current = placed[0]
  for (const element of placed) if (element.getBoundingClientRect().top <= line) current = element
  return elements.indexOf(current)
}

/**
 * Calls ``onChange(index)`` whenever the part of the page being read changes, while ``enabled``:
 * the last of ``elements`` whose top has scrolled past ``readingLine`` (a fraction of the screen's
 * height from the top, or a function giving it in pixels: `ReadingLine`), as worked out by
 * `partBeingRead`. It reads the layout on every scroll, resize and change of the parts' size, so a
 * jump (Home, End, a link) lands on the right part as surely as a slow scroll does. For pages that follow the part being read (the FAQ's index, how
 * it works' stage). Does nothing on the server.
 */
export function useScrollSpy(
  elements: RefObject<readonly (Element | null)[]>,
  readingLine: ReadingLine,
  enabled: boolean,
  onChange: (index: number) => void,
): void {
  const latest = useRef(onChange)
  useEffect(() => {
    latest.current = onChange
  })
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return
    let reported = -1
    let frame = 0
    const update = () => {
      frame = 0
      const index = partBeingRead(elements.current, readingLine)
      if (index === null || index === reported) return
      reported = index
      latest.current(index)
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    for (const element of elements.current) if (element) resized?.observe(element)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      resized?.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [elements, readingLine, enabled])
}
