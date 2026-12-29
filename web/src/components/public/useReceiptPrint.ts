import { type RefObject, useEffect, useRef, useState } from 'react'

import { useReducedMotion } from '../../lib/useReducedMotion'

/** How a receipt's lines show: all at once (``still``), hidden until it scrolls into view
 * (``waiting``), or printing one after another (``printing``, CSS only: no timers). */
export type ReceiptPrint = 'still' | 'waiting' | 'printing'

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
  const [state, setState] = useState<{ print: ReceiptPrint; key: number }>({ print: 'still', key: 0 })
  const canPrint = !reducedMotion && typeof IntersectionObserver !== 'undefined'

  useEffect(() => {
    const element = ref.current
    if (!canPrint || !element) return
    setState((current) => (current.print === 'still' ? { ...current, print: 'waiting' } : current))
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        setState((current) => (current.print === 'waiting' ? { ...current, print: 'printing' } : current))
      },
      { threshold: 0.5 },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [canPrint])

  const replay = () => setState((current) => ({ print: 'printing', key: current.key + 1 }))
  return { ref, print: canPrint ? state.print : 'still', key: state.key, replay: canPrint ? replay : null }
}
