import { type FocusEvent, useCallback, useEffect, useRef, useState } from 'react'

/** The hooks behind the projector's control bar (Controls.tsx). */

/** How long the bar stays after the mouse stops. */
const BAR_MS = 3000

/** Whether the bar is up: for ``BAR_MS`` after the mouse moves, and while focus is inside it.
 * Never while ``hidden`` (a countdown, or the confirm card in its place). Tab brings
 * it up for keyboard users and moves focus to its first control. */
export function useControlBar(
  hidden: boolean,
): { visible: boolean; poke: () => void; onFocus: () => void; onBlur: (event: FocusEvent) => void } {
  const [shown, setShown] = useState(false)
  const [focused, setFocused] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const poke = useCallback(() => {
    setShown(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setShown(false), BAR_MS)
  }, [])
  const visible = !hidden && (shown || focused)
  const up = useRef(visible)
  useEffect(() => {
    up.current = visible
  }, [visible])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || up.current || hidden) return
      event.preventDefault()
      poke()
      // Once the bar is no longer inert (after this render), focus its first control.
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.present-bar button:not(:disabled)')?.focus())
    }
    window.addEventListener('mousemove', poke)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousemove', poke)
      window.removeEventListener('keydown', onKey)
      clearTimeout(timer.current)
    }
  }, [poke, hidden])
  const onFocus = useCallback(() => setFocused(true), [])
  const onBlur = useCallback((event: FocusEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
  }, [])
  return { visible, poke, onFocus, onBlur }
}

/** Whether the window is full screen, kept in step with the browser. */
export function useFullscreen(): { full: boolean; toggle: () => void } {
  const [full, setFull] = useState(() => document.fullscreenElement != null)
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement != null)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])
  return { full, toggle: toggleFullscreen }
}

export function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
  else void document.documentElement.requestFullscreen?.().catch(() => {})
}
