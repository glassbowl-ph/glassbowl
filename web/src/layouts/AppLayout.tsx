import { useEffect, useRef, useState } from 'react'
import { Link, Outlet } from 'react-router'

import { useAuth } from '../auth/context'
import { Lockup } from '../components/Logo'
import { FAQ } from '../components/public/sections'
import { Button } from '../components/ui/Button'
import { buttonClass } from '../components/ui/buttonClass'
import { eventsPath } from '../paths'
import { CONTACT } from '../setup/plan'
import { ThemeToggle } from '../theme/ThemeToggle'
import { initials } from './initials'

import { CrumbContext, CrumbSubContext, TopbarActionsContext } from './crumb'
import { DeleteAccountDialog } from './DeleteAccountDialog'
import './AppLayout.css'

/** Signed-in pages: the top bar (lockup, the open event's name after "Your events", the theme
 * toggle, the page's own actions, help and the account menu) over the page. On a phone the
 * event's name wins the room: the wordmark and "Your events" go first, then the name ellipsizes. */
export function AppLayout() {
  const { account, signOut } = useAuth()
  const [menuOpen, setMenuOpen] = useState(false)
  const [crumb, setCrumb] = useState<string | null>(null)
  const [sub, setSub] = useState<string | null>(null)
  const [actions, setActions] = useState<HTMLElement | null>(null)
  const [signOutFailed, setSignOutFailed] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const email = account?.email ?? ''
  const accountRef = useRef<HTMLDivElement>(null)
  const accountButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const closeOnOutside = (event: PointerEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  return (
    <>
      <header className="topbar">
        <div className="topbar__place">
          <Lockup small />
          {crumb && (
            <div className="topbar__where">
              <nav className="topbar__crumbs" aria-label="Breadcrumb">
                <Link to={eventsPath} className="topbar__up">
                  Your events
                </Link>
                <span className="topbar__slash" aria-hidden="true">
                  /
                </span>
                <span className="topbar__crumb" aria-current="page" title={crumb}>
                  {crumb}
                </span>
              </nav>
              {sub && <span className="topbar__sub">{sub}</span>}
            </div>
          )}
        </div>
        <div className="topbar__end">
          <ThemeToggle />
          <div className="topbar__actions" ref={setActions} />
          {/* A new tab, so an operator mid-draw keeps the console. */}
          <a className="topbar__help" href={FAQ} target="_blank" rel="noopener">
            Help <span className="visually-hidden">(opens in a new tab)</span>
          </a>
          <div className="topbar__account" ref={accountRef}>
            <button
              ref={accountButton}
              type="button"
              className="avatar"
              aria-label={`Account: ${email}`}
              aria-expanded={menuOpen}
              aria-controls="account-menu"
              onClick={() => setMenuOpen((open) => !open)}
            >
              {initials(email)}
            </button>
            {menuOpen && (
              <div id="account-menu" className="account-menu">
                <p className="small muted">Signed in as</p>
                <p className="account-menu__email" title={email}>
                  {email}
                </p>
                {/* The lockup goes home (#87), so the events list is reached from here. */}
                <Link
                  to={eventsPath}
                  className={buttonClass('ghost', 'small')}
                  onClick={() => setMenuOpen(false)}
                >
                  Your events
                </Link>
                <a href={`mailto:${CONTACT}`} className={buttonClass('ghost', 'small')} onClick={() => setMenuOpen(false)}>
                  Email us
                </a>
                <Button
                  variant="ghost"
                  size="small"
                  onClick={() => {
                    setSignOutFailed(false)
                    signOut().catch(() => setSignOutFailed(true))
                  }}
                >
                  Sign out
                </Button>
                {signOutFailed && (
                  <p role="alert" className="alert">
                    Signing out didn’t work. Try again in a moment.
                  </p>
                )}
                <Button
                  variant="ghost"
                  size="small"
                  className="account-menu__delete"
                  onClick={() => {
                    setMenuOpen(false)
                    setDeleting(true)
                  }}
                >
                  Delete account
                </Button>
              </div>
            )}
          </div>
        </div>
      </header>
      {deleting && <DeleteAccountDialog email={email} onClose={() => setDeleting(false)} returnFocus={accountButton} />}
      <CrumbContext value={setCrumb}>
        <CrumbSubContext value={setSub}>
          <TopbarActionsContext value={actions}>
            <Outlet />
          </TopbarActionsContext>
        </CrumbSubContext>
      </CrumbContext>
    </>
  )
}
