import { useState } from 'react'

import { CopyIcon, DownloadIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { SearchField } from '../components/ui/TextField'
import type { PublicEntry, PublicEvent } from '../public/publicApi'
import { counted } from '../lib/counts'
import { IdAnswerStatus } from './IdAnswer'
import { type EventRecord, groupedHash, privateDeletedLine } from './record'
import { saveFile } from './save'
import { ENTRIES_FAILED, type IdRange } from './useEntries'
import { useIdLookup } from './useIdLookup'

/** The frozen entry list: its size, when it was locked in, whether its names were deleted early,
 * its fingerprint, and "find your ID". The list itself (IDs and hashes, never names) loads only
 * when someone asks for it (``load``). */
export function EntryList({ eventId, entries, privateDeleted, closed, timeZone, record, load, range }: {
  eventId: string
  entries: PublicEvent['entries']
  privateDeleted: PublicEvent['privateDeleted']
  /** The event has no owner any more: a list never locked in never will be. */
  closed: boolean
  timeZone: string | null
  record: EventRecord | null
  load: () => Promise<PublicEntry[] | null>
  /** The list's first and last IDs once it has loaded: then the facts say them. */
  range: IdRange | null
}) {
  const lookup = useIdLookup(load, record)
  // A closed event with nothing locked in never had a first draw for the list to come before.
  const lockedIn = closed && record?.rows.length === 0 ? 'locked in' : 'locked in before the first draw'
  const [copied, setCopied] = useState(false)

  if (!entries) {
    return (
      <section className="audit-entries" aria-labelledby="entries-heading">
        <h2 id="entries-heading" className="heading-1 audit-section-title">
          The entry list
        </h2>
        <p className="muted">
          {closed
            ? 'The organiser closed this event before locking in an entry list, so nothing will be drawn.'
            : 'The organiser hasn’t locked in the entry list yet. The record starts when they do.'}
        </p>
      </section>
    )
  }

  const download = async () => {
    const loaded = await load()
    if (!loaded) {
      lookup.setAnswer(ENTRIES_FAILED)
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
      <h2 id="entries-heading" className="heading-1 audit-section-title">
        The entry list
      </h2>
      <p className="audit-entries__facts">
        {counted(entries.count, 'entry', 'entries')}
        {idRange(range)}, {lockedIn} on {lockedAt(entries.frozenAt, timeZone)}. Only public IDs and fingerprints are published, never names.
      </p>
      {privateDeleted && <p className="audit-entries__deleted">{privateDeletedLine(privateDeleted, timeZone)}</p>}
      <div className="surface-card audit-fingerprint">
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
      <form className="audit-find" onSubmit={(event) => void lookup.submit(event)}>
        <SearchField
          id="find-id"
          // Not worded as Check your ticket at the top: this one looks up any ID on the list below.
          label="Find an ID in the list"
          value={lookup.query}
          onChange={(event) => lookup.change(event.target.value)}
          // Not an example ID: events use their own (T001, GB-0001…), shown in the tables above.
          placeholder="Any entry’s ID"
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
      <IdAnswerStatus answer={lookup.answer} />
    </section>
  )
}

/** " (GB-0001 to GB-0400)", as audit.html says the list's IDs, once the list has loaded: it loads only
 * when someone asks, so before that the range isn't known. */
function idRange(range: IdRange | null): string {
  if (!range) return ''
  return range.first === range.last ? ` (${range.first})` : ` (${range.first} to ${range.last})`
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
