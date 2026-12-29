import { type FormEvent, useState } from 'react'

import { CopyIcon, DownloadIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { SearchField } from '../components/ui/TextField'
import type { PublicEntry, PublicEvent } from '../public/publicApi'
import { IdAnswer } from './IdAnswer'
import { answerFor, type EventRecord, groupedHash, type IdAnswerData } from './record'
import { saveFile } from './save'
import { ENTRIES_FAILED } from './useEntries'

/** The frozen entry list: its size, when it was locked in, its fingerprint, and "find your ID".
 * The list itself (IDs and hashes, never names) loads only when someone asks for it (``load``). */
export function EntryList({ eventId, entries, timeZone, record, load, loaded }: {
  eventId: string
  entries: PublicEvent['entries']
  timeZone: string | null
  record: EventRecord | null
  load: () => Promise<PublicEntry[] | null>
  /** The list once loaded: then the facts say its first and last IDs. */
  loaded: readonly PublicEntry[] | null
}) {
  const [query, setQuery] = useState('')
  const [answer, setAnswer] = useState<IdAnswerData | string | null>(null)
  const [copied, setCopied] = useState(false)

  if (!entries) {
    return (
      <section className="audit-entries" aria-labelledby="entries-heading">
        <h2 id="entries-heading" className="audit-section-title">
          The entry list
        </h2>
        <p className="muted">The organiser hasn’t locked in the entry list yet. The record starts when they do.</p>
      </section>
    )
  }

  const find = async (event: FormEvent) => {
    event.preventDefault()
    if (!query.trim()) return
    const loaded = await load()
    setAnswer(loaded ? answerFor(loaded, query, record) : ENTRIES_FAILED)
  }

  const download = async () => {
    const loaded = await load()
    if (!loaded) {
      setAnswer(ENTRIES_FAILED)
      return
    }
    const csv = ['id,private_hash,leaf_hash', ...loaded.map((e) => `${e.id},${e.privateHash},${e.leafHash}`)].join('\n')
    saveFile(new Blob([`${csv}\n`], { type: 'text/csv' }), `glassbowl-${eventId}-entries.csv`)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(entries.poolRoot)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <section className="audit-entries" aria-labelledby="entries-heading">
      <h2 id="entries-heading" className="audit-section-title">
        The entry list
      </h2>
      <p className="audit-entries__facts">
        {entries.count.toLocaleString('en-US')} {entries.count === 1 ? 'entry' : 'entries'}
        {idRange(loaded)}, locked in before the first draw
        on {lockedAt(entries.frozenAt, timeZone)}. Only public IDs and fingerprints are published, never names.
      </p>
      <div className="audit-fingerprint">
        <span className="audit-fingerprint__label">
          <abbr title="The Merkle root of the entry list: one hash that changes if any entry is added, removed or changed">
            List fingerprint
          </abbr>
        </span>
        <code title={`Merkle root (sha256): ${entries.poolRoot}`}>sha256 {groupedHash(entries.poolRoot)}</code>
        <Button variant="ghost" size="small" onClick={() => void copy()}>
          <CopyIcon />
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <form className="audit-find" onSubmit={(event) => void find(event)}>
        <SearchField
          id="find-id"
          label="Find your ID"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setAnswer(null)
          }}
          // Not an example ID: events use their own (T001, GB-0001…), shown in the tables above.
          placeholder="The ID on your ticket"
          autoComplete="off"
          enterKeyHint="search"
        />
        {/* Never disabled while the list loads, so focus stays put (see TicketCheck). */}
        <Button type="submit">
          Find
        </Button>
        <Button variant="secondary" onClick={() => void download()}>
          <DownloadIcon />
          Download all IDs (CSV)
        </Button>
      </form>
      <p className="audit-find__answer" role="status">
        {answer && <IdAnswer answer={answer} />}
      </p>
    </section>
  )
}

/** " (GB-0001 to GB-0400)", as audit.html says the list's IDs, once the list has loaded: it loads only
 * when someone asks, so before that the range isn't known. */
function idRange(list: readonly PublicEntry[] | null): string {
  const first = list?.[0]?.id
  const last = list?.at(-1)?.id
  if (!first || !last) return ''
  return first === last ? ` (${first})` : ` (${first} to ${last})`
}

/** "14 March 2027 at 19:02", in the event's time zone when it has one. */
function lockedAt(iso: string, timeZone: string | null): string {
  const options: Intl.DateTimeFormatOptions = { dateStyle: 'long', timeStyle: 'short' }
  try {
    return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: timeZone ?? undefined }).format(new Date(iso))
  } catch {
    return new Intl.DateTimeFormat('en-GB', options).format(new Date(iso))
  }
}
