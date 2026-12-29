import { type FormEvent, useState } from 'react'

import type { PublicEntry } from '../public/publicApi'
import { answerFor, type EventRecord, type IdAnswerData } from './record'
import { ENTRIES_FAILED } from './useEntries'

/** A typed ID and the record's answer for it, as Check your ticket and Find your ID ask: the list
 * loads on the first ask, and typing again clears the last answer. */
export function useIdLookup(load: () => Promise<PublicEntry[] | null>, record: EventRecord | null) {
  const [query, setQuery] = useState('')
  const [answer, setAnswer] = useState<IdAnswerData | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!query.trim()) return
    const loaded = await load()
    setAnswer(loaded ? answerFor(loaded, query, record) : ENTRIES_FAILED)
  }

  const change = (value: string) => {
    setQuery(value)
    setAnswer(null)
  }

  return { query, change, answer, setAnswer, submit }
}
