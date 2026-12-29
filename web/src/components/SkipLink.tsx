import type { MouseEvent } from 'react'

import './SkipLink.css'

/** The first thing the keyboard reaches: a jump past the header to the page's content (the
 * element with id ``target``). Hidden until focused. It moves focus itself, so the next Tab
 * continues inside the content in every browser, and the router never sees a hash change. */
export function SkipLink({ target = 'main' }: { target?: string }) {
  const jump = (event: MouseEvent<HTMLAnchorElement>) => {
    const content = document.getElementById(target)
    if (!content) return
    event.preventDefault()
    // Focusable from script only, so it never becomes a stop on the Tab order.
    if (!content.hasAttribute('tabindex')) content.setAttribute('tabindex', '-1')
    content.focus()
    content.scrollIntoView?.()
  }
  return (
    <a className="skip-link" href={`#${target}`} onClick={jump}>
      Skip to content
    </a>
  )
}
