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

function initial(event: EventSummary, checkout: string | null): CheckoutReturn {
  if (checkout === 'cancelled') return 'cancelled'
  const paid = checkout === 'done' || sessionStorage.getItem(pendingKey(event.id)) !== null
  if (!paid) return 'none'
  return event.plan === 'FREE' ? 'waiting' : 'done'
}

/** Polar sends the organiser back with ``?checkout=done`` (or ``cancelled``), possibly before
 * its webhook has reached the server. Refetches the event until its plan has changed, then hands
 * it to ``onPaid``. */
export function useCheckoutReturn(event: EventSummary, onPaid: (event: EventSummary) => void): CheckoutReturn {
  const [params, setParams] = useSearchParams()
  const [status, setStatus] = useState<CheckoutReturn>(() => initial(event, params.get('checkout')))

  useEffect(() => {
    if (status === 'waiting') sessionStorage.setItem(pendingKey(event.id), '1')
    if (status === 'done' || status === 'cancelled') sessionStorage.removeItem(pendingKey(event.id))
  }, [status, event.id])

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
        getEvent(event.id)
          .then((fresh) => {
            if (!current) return
            answers += 1
            if (fresh.plan !== 'FREE') {
              onPaid(fresh)
              setStatus('done')
            } else if (answers >= POLLS) {
              setStatus('slow')
            } else {
              poll()
            }
          })
          .catch(() => {
            if (!current) return
            answers += 1
            if (answers >= POLLS) setStatus('slow')
            else poll()
          })
      }, POLL_MS)
    }
    poll()
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [status, event.id, onPaid])

  return status
}
