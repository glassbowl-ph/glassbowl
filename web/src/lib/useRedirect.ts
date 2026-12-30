import { useEffect } from 'react'
import { useNavigate } from 'react-router'

/** Goes to ``to`` (replacing this entry) once it isn't ``null``, while the caller keeps rendering
 * its own screen. ``<Navigate>`` renders nothing until the next page commits, and with lazy routes
 * that waits for the page's chunk: an empty page on a slow connection (#133). The router keeps
 * the current page shown until the next one is ready, so the caller's screen stays up meanwhile.
 * ``navigate`` is stable in a data router, so a re-render while it waits doesn't go again. */
export function useRedirect(to: string | null) {
  const navigate = useNavigate()
  useEffect(() => {
    if (to !== null) void navigate(to, { replace: true })
  }, [navigate, to])
}
