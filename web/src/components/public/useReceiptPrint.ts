import { type RefObject, useRef, useState, useSyncExternalStore } from 'react'

import { useOnScreen } from '../../lib/useOnScreen'
import { useReducedMotion } from '../../lib/useReducedMotion'

/** How a receipt's lines show: all at once (``still``), hidden until it scrolls into view
 * (``waiting``), printing one after another (``printing``, CSS only: no timers), or as empty
 * outlines for a check not run yet (``blank``). */
export type ReceiptPrint = 'still' | 'waiting' | 'printing' | 'blank'

const NO_CHANGES = () => () => {}

/** False on the server and while hydrating, true after: the pre-rendered page shows every line. */
const useHydrated = () =>
  useSyncExternalStore(
    NO_CHANGES,
    () => true,
    () => false,
  )

/**
 * Prints a receipt once it's half in view, and again on ``replay``. Before hydrating, and with
 * reduced motion or no IntersectionObserver, it stays ``still``: every line shows. ``key`` changes on
 * each print, so give it to the receipt to restart its CSS animation.
 */
export function useReceiptPrint(): {
  ref: RefObject<HTMLElement | null>
  print: ReceiptPrint
  key: number
  replay: (() => void) | null
} {
  const ref = useRef<HTMLElement | null>(null)
  const reducedMotion = useReducedMotion()
  const hydrated = useHydrated()
  const [printed, setPrinted] = useState({ done: false, key: 0 })
  const canPrint = hydrated && !reducedMotion && typeof IntersectionObserver !== 'undefined'
  // Watches until the first print, then lets go.
  const onScreen = useOnScreen(ref, { threshold: 0.5, enabled: canPrint && !printed.done })
  if (canPrint && onScreen && !printed.done) setPrinted({ ...printed, done: true })

  const replay = () => setPrinted((current) => ({ done: true, key: current.key + 1 }))
  let print: ReceiptPrint = 'still'
  if (canPrint) print = printed.done || onScreen ? 'printing' : 'waiting'
  return { ref, print, key: printed.key, replay: canPrint ? replay : null }
}
