import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'

import { type Account, currentAccount, setSessionEndedHandler, signOut as apiSignOut } from '../api'
import { Button } from '../components/ui/Button'
import { AuthContext } from './context'
import { setSignedInHint } from './signedInHint'
import { PageMain } from '../components/PageMain'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [account, setAccountState] = useState<Account | null | undefined>(undefined)
  // Every change goes through here, so the public pages' hint stays in step: sign-in sets it;
  // sign-out and a 401 clear it. Written now, not in an effect, because the page can unmount with
  // the change. (Account deletion clears the hint itself and leaves for home: DeleteAccountDialog.)
  const changed = useRef(false)
  const setAccount = useCallback((next: Account | null) => {
    changed.current = true
    setSignedInHint(next !== null)
    setAccountState(next)
  }, [])
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    currentAccount()
      .then((found) => {
        if (!current) return
        // A sign-in (or out) that happens first wins over this (older) answer.
        if (changed.current) return
        setAccountState(found)
        setSignedInHint(found !== null)
      })
      // Not a 401 (that's ``null``) but the server or network failing: don't pretend the
      // visitor is signed out, offer to try again.
      .catch(() => current && setFailed(true))
    return () => {
      current = false
    }
  }, [attempt])

  useEffect(() => {
    setSessionEndedHandler(() => setAccount(null))
    return () => setSessionEndedHandler(() => {})
  }, [setAccount])

  const signOut = useCallback(async () => {
    await apiSignOut()
    setAccount(null)
  }, [setAccount])

  if (failed && account === undefined) {
    return (
      <PageMain className="centered">
        <h1 className="heading-1">Glassbowl didn’t answer</h1>
        <p className="muted">Checking whether you’re signed in failed. It’s usually brief.</p>
        <Button
          onClick={() => {
            setFailed(false)
            setAttempt((n) => n + 1)
          }}
        >
          Try again
        </Button>
      </PageMain>
    )
  }
  return <AuthContext value={{ account, setAccount, signOut }}>{children}</AuthContext>
}
