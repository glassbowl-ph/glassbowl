import { type FormEvent, useRef, useState } from 'react'

import type { PublicEntry } from '../public/publicApi'
import { answerFor, type EventRecord, type IdAnswerData } from './record'
import { ENTRIES_FAILED } from './useEntries'

/** A typed ID and the record's answer for it, as Check your ticket and Find your ID ask: the list
 * loads on the first ask, and typing again clears the last answer (and drops one still loading for
 * the ID as it was). */
export function useIdLookup(load: () => Promise<PublicEntry[] | null>, record: EventRecord | null) {
  const [query, setQuery] = useState('')
  const [answer, setAnswer] = useState<IdAnswerData | null>(null)
  const typed = useRef('')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!query.trim()) return
    const asked = query
    const loaded = await load()
    if (typed.current !== asked) return
    setAnswer(loaded ? answerFor(loaded, query, record) : ENTRIES_FAILED)
  }

  const change = (value: string) => {
    typed.current = value
    setQuery(value)
    setAnswer(null)
  }

  return { query, change, answer, setAnswer, submit }
}
