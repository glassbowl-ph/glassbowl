import { type FormEvent, useState } from 'react'

import { CopyIcon, DownloadIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { SearchField } from '../components/ui/TextField'
import { type PublicEntry, type PublicEvent, publicEntries } from '../public/publicApi'
import { type EventRecord, groupedHash, voidWords } from './record'
import { saveFile } from './save'

/** The frozen entry list: its size, when it was locked in, its fingerprint, and "find your ID".
 * The list itself (IDs and hashes, never names) loads only when someone asks for it. */
export function EntryList({ eventId, entries, timeZone, record }: {
  eventId: string
  entries: PublicEvent['entries']
  timeZone: string | null
  record: EventRecord | null
}) {
  const [list, setList] = useState<PublicEntry[] | null>(null)
  const [query, setQuery] = useState('')
  const [answer, setAnswer] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)

  if (!entries) {
    return (
      <section className="audit-entries" aria-labelledby="entries-heading">
        <h2 id="entries-heading" className="audit-round__title">
          The entry list
        </h2>
        <p className="muted">The organiser hasn’t locked in the entry list yet. The record starts when they do.</p>
      </section>
    )
  }

  const load = async (): Promise<PublicEntry[] | null> => {
    if (list) return list
    setBusy(true)
    try {
      const loaded = await publicEntries(eventId)
      setList(loaded)
      return loaded
    } catch {
      setAnswer('The entry list couldn’t be loaded. Check your connection and try again.')
      return null
    } finally {
      setBusy(false)
    }
  }

  const find = async (event: FormEvent) => {
    event.preventDefault()
    const id = query.trim().toUpperCase()
    if (!id) return
    const loaded = await load()
    if (!loaded) return
    const found = loaded.find((entry) => entry.id.toUpperCase() === id)
    setAnswer(found ? `${found.id} is in the list. ${standing(found.id, record)}` : `There’s no ${id} in the list. Check the ID on your ticket.`)
  }

  const download = async () => {
    const loaded = await load()
    if (!loaded) return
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
      <h2 id="entries-heading" className="audit-round__title">
        The entry list
      </h2>
      <p className="muted">
        {entries.count.toLocaleString('en-US')} {entries.count === 1 ? 'entry' : 'entries'}, locked in before the first draw
        on {lockedAt(entries.frozenAt, timeZone)}. Only public IDs and fingerprints are published, never names.
      </p>
      <div className="audit-fingerprint">
        <span className="audit-fingerprint__label">List fingerprint (Merkle root)</span>
        <code title={entries.poolRoot}>sha256 {groupedHash(entries.poolRoot)}</code>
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
        <Button type="submit" disabled={busy}>
          Find
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => void download()}>
          <DownloadIcon />
          Download all IDs (CSV)
        </Button>
      </form>
      <p className="audit-find__answer" role="status">
        {answer}
      </p>
    </section>
  )
}

/** What became of an entry in the draws so far: a win that counts first, then a redraw or a
 * voided batch it was drawn in. */
function standing(id: string, record: EventRecord | null): string {
  const rows = record?.rounds.flatMap((round) => round.rows) ?? []
  const where = (row: { round: number; batch: number }) => `Round ${row.round} · Batch ${row.batch}`
  const won = rows.filter((row) => row.status === 'REVEALED' && row.winners.includes(id))
  if (won.length > 0) return `It won in ${won.map(where).join(' and ')}.`
  for (const row of rows) {
    const replaced = row.replacements.find((r) => r.entryId === id)
    if (replaced) return `It was drawn in ${where(row)}, then redrawn: “${replaced.reason}”.`
  }
  const voided = rows.find((row) => row.status === 'VOIDED' && row.winners.includes(id))
  if (voided) return `It was drawn in ${where(voided)}, which was set aside (${voidWords(voided.voidReason).text}).`
  return 'It hasn’t been drawn.'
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
