import { useSyncExternalStore } from 'react'

const pageVisible = () => !document.hidden

function subscribeToVisibility(onChange: () => void): () => void {
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}

/** Whether the tab is showing, so animations and timers can rest while it's hidden. On the server
 * and while hydrating, yes: the page is rendered as it looks on screen. */
export function usePageVisible(): boolean {
  return useSyncExternalStore(subscribeToVisibility, pageVisible, () => true)
}
