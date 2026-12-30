import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'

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
 * heard from Polar (``pass_checkout``), which every tab and device sees. */
function initial(event: EventSummary, checkout: string | null): CheckoutReturn {
  if (checkout === 'cancelled') return 'cancelled'
  const paid =
    checkout === 'done' ||
    sessionStorage.getItem(pendingKey(event.id)) !== null ||
    event.pass_checkout?.status === 'paid'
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
