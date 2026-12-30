import { useSyncExternalStore } from 'react'

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

const prefersReducedMotion = () => window.matchMedia?.(REDUCED_MOTION).matches ?? false

function subscribeToMotion(onChange: () => void): () => void {
  const media = window.matchMedia?.(REDUCED_MOTION)
  media?.addEventListener('change', onChange)
  return () => media?.removeEventListener('change', onChange)
}

/** Whether the person prefers reduced motion. On the server (the build's pre-render) and while
 * hydrating, no: the page is rendered in motion, as most see it, and the browser renders again
 * with the real setting straight after, so hydration matches either way. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeToMotion, prefersReducedMotion, () => false)
}
