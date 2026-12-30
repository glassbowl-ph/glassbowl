import { useEffect, useState } from 'react'

import { listRounds, type Round } from '../api'
import { messageOf } from '../lib/errorMessages'

/** The event's rounds for a setup step: ``null`` until they load, and ``failure`` if they didn't. */
export function useRounds(eventId: string): { rounds: Round[] | null; failure: string | null } {
  const [rounds, setRounds] = useState<Round[] | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    listRounds(eventId)
      .then((found) => current && setRounds(found))
      .catch((error: unknown) => current && setFailure(messageOf(error)))
    return () => {
      current = false
    }
  }, [eventId])

  return { rounds, failure }
}
