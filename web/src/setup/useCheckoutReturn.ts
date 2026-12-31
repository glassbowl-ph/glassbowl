import { useCallback, useEffect, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router'

import { type EventSummary, getEvent } from '../api'

/** Where the organiser is after Polar sends them back: ``waiting`` for the webhook to land,
 * ``done`` once the event has its pass, ``slow`` if that takes over a minute, ``cancelled`` if
 * they left the payment page without paying. */
export type CheckoutReturn = 'none' | 'waiting' | 'done' | 'slow' | 'cancelled'

export const POLL_MS = 2_000

/** While a payment is on its way, nothing offers to buy again. */
export const paying = (status: CheckoutReturn) => status === 'waiting' || status === 'slow'
const POLLS = 30

/** Remembered for the tab's session, so a reload while the payment is on its way keeps waiting
 * instead of offering "Buy" again. */
const pendingKey = (eventId: string) => `glassbowl:checkout:${eventId}`

/** Paid by what this tab saw (Polar's redirect, or the flag a reload kept) or by what the server
 * heard from Polar (``pass_checkout``), which every tab and device sees. The server's word beats
 * Polar's back link in another tab: after a payment, nothing says "Nothing was charged". */
function initial(event: EventSummary, checkout: string | null): CheckoutReturn {
  const serverPaid = event.pass_checkout?.status === 'paid'
  if (checkout === 'cancelled' && !serverPaid) return 'cancelled'
  const paid = serverPaid || checkout === 'done' || sessionStorage.getItem(pendingKey(event.id)) !== null
  if (!paid) return 'none'
  return event.plan === 'FREE' ? 'waiting' : 'done'
}

/** Polar sends the organiser back with ``?checkout=done`` (or ``cancelled``), possibly before
 * its webhook has reached the server; another tab or device learns it from the event's
 * ``pass_checkout``. Refetches the event until its plan has changed, then hands it to ``onPaid``.
 * Called once for all the setup steps, so moving between them doesn't restart the wait: the
 * query is read on the first render, and the status is worked out once ``event`` has loaded. */
export function useCheckoutReturn(
  eventId: string,
  event: EventSummary | null,
  onPaid: (event: EventSummary) => void,
): CheckoutReturn {
  const [params, setParams] = useSearchParams()
  const [returned] = useState(() => params.get('checkout'))
  const [held, setHeld] = useState<CheckoutReturn | null>(null)
  if (held === null && event !== null) setHeld(initial(event, returned))
  const status = held ?? 'none'

  useEffect(() => {
    if (status === 'waiting') sessionStorage.setItem(pendingKey(eventId), '1')
    if (status === 'done' || status === 'cancelled') sessionStorage.removeItem(pendingKey(eventId))
  }, [status, eventId])

  useEffect(() => {
    if (params.has('checkout')) setParams({}, { replace: true, preventScrollReset: true })
  }, [params, setParams])

  useEffect(() => {
    if (status !== 'waiting') return
    let answers = 0
    let current = true
    let timer: number | undefined
    // One request at a time, the next only after an answer: a waking server isn't flooded,
    // and "slow" means 30 answers without the pass, not 30 requests sent.
    const poll = () => {
      timer = window.setTimeout(() => {
        getEvent(eventId)
          .then((fresh) => {
            if (!current) return
            answers += 1
            if (fresh.plan !== 'FREE') {
              onPaid(fresh)
              setHeld('done')
            } else if (answers >= POLLS) {
              setHeld('slow')
            } else {
              poll()
            }
          })
          .catch(() => {
            if (!current) return
            answers += 1
            if (answers >= POLLS) setHeld('slow')
            else poll()
          })
      }, POLL_MS)
    }
    poll()
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [status, eventId, onPaid])

  return status
}

const settled = (status: CheckoutReturn) => status === 'done' || status === 'cancelled'

/** Which checkout note the setup shows, and a way to close it. While the payment is on its way the
 * note shows on every step. Once it's settled (the pass arrived, or the payment was cancelled), it
 * shows on the step it settled on, until the organiser closes it or moves to another step. */
export function useCheckoutNote(status: CheckoutReturn): { note: CheckoutReturn; dismiss: () => void } {
  const { pathname } = useLocation()
  const [seen, setSeen] = useState(status)
  // The step a settled note shows on, or ``null`` once it's gone.
  const [shownOn, setShownOn] = useState<string | null>(settled(status) ? pathname : null)
  if (status !== seen) {
    setSeen(status)
    setShownOn(settled(status) ? pathname : null)
  } else if (shownOn !== null && shownOn !== pathname) {
    setShownOn(null)
  }
  const dismiss = useCallback(() => setShownOn(null), [])
  return { note: settled(status) && shownOn !== pathname ? 'none' : status, dismiss }
}
