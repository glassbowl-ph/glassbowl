import { type FocusEvent, useEffect, useId, useRef, useState } from 'react'
import { Link, NavLink } from 'react-router'

import { useSignedInHint } from '../../auth/signedInHint'
import { eventsPath } from '../../paths'
import { CONTACT } from '../../setup/plan'
import { ThemeToggle } from '../../theme/ThemeToggle'
import { CloseIcon, MenuIcon } from '../icons'
import { Lockup } from '../Logo'
import { buttonClass } from '../ui/buttonClass'
import { SECTIONS } from './sections'
import './PublicNav.css'

/** The footer's links, as SPEC's public footer lists them: home, the sections, then the legal pages. */
const FOOTER_LINKS = [{ label: 'Home', to: '/' }, ...SECTIONS, { label: 'Terms', to: '/terms' }, { label: 'Privacy', to: '/privacy' }] as const

function SectionLinks({ onFollow }: { onFollow?: () => void }) {
  return SECTIONS.map(({ label, to }) => (
    <li key={to}>
      <NavLink to={to} onClick={onFollow}>
        {label}
      </NavLink>
    </li>
  ))
}

/** The top of the public pages: the lockup, their sections, the theme toggle and the way in
 * (Sign in and Start free; left out with ``wayIn={false}``, on the sign-in page itself). When the
 * nav itself is narrow (a container query, so /design can show it in a phone frame), the sections
 * and the way in fold behind a round menu button: a disclosure below the bar, not a modal. While
 * open it dims the page under it; a click there, Esc, following a link, or focus leaving the nav
 * (Tab past its last link) closes it, so the keyboard never lands on content hidden under it. */
export function PublicNav({ wayIn: showWayIn = true }: { wayIn?: boolean }) {
  const [open, setOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const close = () => setOpen(false)
  // Focus moving somewhere outside the nav, not just away from the window (no related target).
  const closeOnLeave = (event: FocusEvent<HTMLElement>) => {
    const to = event.relatedTarget
    if (open && to instanceof Node && !event.currentTarget.contains(to)) setOpen(false)
  }
  // From a flag in localStorage, never a request: these pages mustn't wake the API.
  const signedIn = useSignedInHint()
  const wayIn = signedIn ? eventsPath : '/sign-in'
  const wayInLabel = signedIn ? 'Your events' : 'Sign in'
  useEffect(() => {
    if (!open) return
    // Esc closes the menu and puts focus back on its button, so the keyboard keeps its place.
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      menuButton.current?.focus()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [open])

  return (
    <nav className="public-nav" aria-label="Glassbowl" onBlur={closeOnLeave}>
      <div className="public-nav__bar">
        <Lockup />
        <ul className="public-nav__links">
          <SectionLinks />
        </ul>
        <div className="public-nav__end">
          <ThemeToggle />
          {showWayIn && (
            <>
              <Link to={wayIn} className={buttonClass('ghost', 'small')}>
                {wayInLabel}
              </Link>
              <Link to="/sign-in" className={buttonClass('primary', 'small')}>
                Start free
              </Link>
            </>
          )}
          <button
            ref={menuButton}
            type="button"
            className="theme-toggle public-nav__menu-button"
            aria-label="Menu"
            aria-expanded={open}
            aria-controls={menuId}
            onClick={() => setOpen((was) => !was)}
          >
            {open ? <CloseIcon size={22} /> : <MenuIcon size={22} />}
          </button>
        </div>
      </div>
      {/* Always there, so the button's aria-controls names it; following one of its links closes it. */}
      <div id={menuId} className="public-menu" hidden={!open}>
        <ul className="public-menu__links">
          <SectionLinks onFollow={close} />
        </ul>
        {showWayIn && (
          <div className="public-menu__end">
            <Link to="/sign-in" className={buttonClass()} onClick={close}>
              Start free
            </Link>
            <Link to={wayIn} className={buttonClass('ghost')} onClick={close}>
              {wayInLabel}
            </Link>
          </div>
        )}
      </div>
      {/* The dimmed page under the open menu; a click on it closes the menu. Not a control of its own
          (Esc and the menu button do the same for the keyboard). */}
      {open && <div className="public-menu-scrim" aria-hidden="true" onClick={close} />}
    </nav>
  )
}

/** The foot of the public pages: the ring motif with its one lifted ball, the year, and the links,
 * the current page's marked (``aria-current="page"``). */
export function PublicFooter() {
  return (
    <footer className="public-footer">
      <FooterMotif />
      <div className="public-footer__inner">
        <span>© {__BUILD_YEAR__} Glassbowl</span>
        <nav aria-label="Footer">
          <ul className="public-footer__links">
            {FOOTER_LINKS.map(({ label, to }) => (
              <li key={to}>
                {/* Marks its own page, as the nav does; home only at "/", not on every page under it. */}
                <NavLink to={to} end>
                  {label}
                </NavLink>
              </li>
            ))}
            <li>
              <a href={`mailto:${CONTACT}`}>Contact</a>
            </li>
          </ul>
        </nav>
      </div>
    </footer>
  )
}

/** Entries as rings in two rows, and the winner lifted above them: faq.html's footer motif. */
const FOOTER_RINGS = [
  [40, 58], [64, 58], [88, 58], [112, 58], [136, 58], [52, 38], [76, 38], [100, 38], [124, 38],
  [164, 58], [188, 58], [212, 58], [236, 58], [260, 58], [176, 38], [200, 38], [248, 38],
] as const

function FooterMotif() {
  return (
    <svg className="public-footer__motif" width="300" height="72" viewBox="0 0 300 72" aria-hidden="true">
      {FOOTER_RINGS.map(([x, y]) => (
        <circle key={`${x},${y}`} className="public-footer__ring" cx={x} cy={y} r="10" />
      ))}
      <circle className="public-footer__ball" cx="224" cy="12" r="10" />
    </svg>
  )
}
