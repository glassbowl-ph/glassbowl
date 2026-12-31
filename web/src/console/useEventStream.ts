import { useEffect, useRef, useState } from 'react'

import { streamUrl } from '../api'

import { eventAccess } from './access'

/** One audit record, as the console stream sends it. */
export type StreamRecord = { seq: number; type: string; at: string; payload: Record<string, unknown> }

/** The stream: following the event, reconnecting after a drop, or refused for good because this
 * account can no longer open the event (removed from it, or the event was closed). */
export type StreamStatus = 'connected' | 'reconnecting' | 'gone'

const RETRY_MS = 3000
const RETRY_MAX_MS = 60_000

/** The record types the console acts on. The server names each message after its record type,
 * so others (event.renamed, member.added…) aren't delivered: nothing on screen depends on them. */
const TYPES = ['draw.commit', 'draw.reveal', 'draw.redraw', 'draw.void', 'round.configured']

/** Follows the event's audit records from just after ``after`` (``null``: not yet known).
 * ``onRecord`` gets each record; ``onReconnect`` runs whenever the stream comes back after a
 * drop, so the caller can reload whatever it may have missed (such as a batch the server
 * revealed meanwhile). Returns the stream's status.
 *
 * The browser retries a dropped stream by itself. If the server refuses it outright, this retries
 * with a growing pause (each attempt checks access, which reads the database, so a forgotten tab
 * mustn't keep at it every few seconds), and stops for good once access is gone: ``'gone'`` on a
 * 403 or 404, while an ended session (401) goes back to sign-in. */
export function useEventStream(
  eventId: string,
  after: number | null,
  onRecord: (record: StreamRecord) => void,
  onReconnect: () => void,
): StreamStatus {
  const [status, setStatus] = useState<StreamStatus>('connected')
  const handlers = useRef({ onRecord, onReconnect })
  useEffect(() => {
    handlers.current = { onRecord, onReconnect }
  })

  useEffect(() => {
    if (after === null || typeof EventSource === 'undefined') return
    let last = after
    let source: EventSource | null = null
    let retry: ReturnType<typeof setTimeout> | undefined
    let dropped = false
    let stopped = false
    let pause = RETRY_MS

    const retryLater = () => {
      retry = setTimeout(async () => {
        const access = await eventAccess(eventId) // a session that ended goes back to sign-in from here
        if (stopped || access === 'signed-out') return
        if (access === 'gone') setStatus('gone')
        else connect()
      }, pause)
      pause = Math.min(pause * 2, RETRY_MAX_MS)
    }

    const connect = () => {
      source = new EventSource(streamUrl(eventId, last), { withCredentials: true })
      source.onopen = () => {
        pause = RETRY_MS
        setStatus('connected')
        if (dropped) handlers.current.onReconnect()
        dropped = false
      }
      source.onerror = () => {
        setStatus('reconnecting')
        dropped = true
        // The browser retries by itself unless the server refused the stream outright.
        if (source?.readyState === EventSource.CLOSED && !stopped) {
          source.close()
          retryLater()
        }
      }
      for (const type of TYPES) source.addEventListener(type, handle as EventListener)
    }

    const handle = (message: MessageEvent<string>) => {
      const record = JSON.parse(message.data) as StreamRecord
      if (record.seq <= last) return
      last = record.seq
      handlers.current.onRecord(record)
    }

    connect()
    return () => {
      stopped = true
      clearTimeout(retry)
      source?.close()
    }
  }, [eventId, after])

  return status
}
