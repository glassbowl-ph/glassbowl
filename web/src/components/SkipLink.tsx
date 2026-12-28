import './SkipLink.css'

/** The first thing the keyboard reaches: a jump past the header to the page's content (the
 * element with id ``target``). Hidden until focused. */
export function SkipLink({ target = 'main' }: { target?: string }) {
  return (
    <a className="skip-link" href={`#${target}`}>
      Skip to content
    </a>
  )
}
