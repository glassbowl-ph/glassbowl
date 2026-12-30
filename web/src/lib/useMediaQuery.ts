import { useCallback, useSyncExternalStore } from 'react'

/** Whether the media ``query`` matches, kept in step as the window changes. Where the browser has
 * no ``matchMedia`` (tests, the build's pre-render), it doesn't. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia?.(query)
      media?.addEventListener('change', onChange)
      return () => media?.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? false, () => false)
}
