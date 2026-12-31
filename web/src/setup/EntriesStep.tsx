import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { type EventSummary, importPaste, importUpload, inspectUpload } from '../api'
import { InfoIcon, WarningIcon } from '../components/icons'
import { DropZone } from '../components/ui/controls'
import { pastedLines } from '../components/ui/pasted'
import { PasteBox } from '../components/ui/TextField'
import { counted, formatCount, plural } from '../lib/counts'
import { messageOf } from '../lib/errorMessages'

import { useSetup } from './context'
import { autoIdRange } from './ids'
import { overPlan, overPlanWords, planName } from './plan'
import { setupPath } from './steps'
import { StepPage } from './StepPage'
import { paying as payingNow } from './useCheckoutReturn'

const ACCEPT = '.csv,.xlsx,.txt,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** The list already loaded is over the plan: said here too, not only at Check IDs (review-2 #20). */
const loadedOverWords = (event: EventSummary, total: number, paying: boolean) =>
  overPlanWords(event, total, {
    opening: `That’s ${formatCount(total - event.limits.entries)} over ${planName(event)}’s limit of ${formatCount(event.limits.entries)} entries.`,
    then: 'continue',
    where: 'at Check IDs',
    paying,
  })

/** Whether the columns step sent us back for want of a file (a reload loses it). */
const fileDropped = (state: unknown) =>
  typeof state === 'object' && state !== null && (state as { fileDropped?: unknown }).fileDropped === true

/** Screen 3.3: upload a file, or paste a short list. */
export function EntriesStep() {
  const { event, setUpload, list, recordImport, checkout } = useSetup()
  const loaded = list.total
  const navigate = useNavigate()
  const location = useLocation()
  // Read once, then cleared from the history entry, so a reload or Back doesn't say it again.
  const [dropped, setDropped] = useState(() => fileDropped(location.state))
  useEffect(() => {
    if (!fileDropped(location.state)) return
    const { pathname, search, hash } = location
    void navigate({ pathname, search, hash }, { replace: true, state: null })
  }, [location, navigate])
  const [text, setText] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const [pasteFailure, setPasteFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** The file being read, named in the drop zone while it is. */
  const [reading, setReading] = useState<string | null>(null)
  /** How many pasted entries are being imported, said on Continue while they are. */
  const [importing, setImporting] = useState<number | null>(null)

  const chooseFile = async (file: File) => {
    setDropped(false)
    setBusy(true)
    setReading(file.name)
    setFailure(null)
    try {
      const inspection = await inspectUpload(event.id, file)
      if (inspection.format === 'txt') {
        // One entry per line: there are no columns to choose.
        const summary = await importUpload(event.id, file, { id_column: null, label_column: null, sheet: null })
        setUpload(null)
        recordImport(summary)
        navigate(setupPath(event.id, 'check'))
        return
      }
      setUpload({ file, inspection })
      navigate(setupPath(event.id, 'columns'))
    } catch (error) {
      setFailure(messageOf(error))
      setBusy(false)
      setReading(null)
    }
  }

  const proceed = async () => {
    setFailure(null)
    setPasteFailure(null)
    if (!text.trim()) {
      if (loaded) navigate(setupPath(event.id, 'check'))
      else setFailure('Add a file or paste your entries first.')
      return
    }
    setBusy(true)
    setImporting(pastedLines(text).length)
    try {
      const summary = await importPaste(event.id, text)
      setUpload(null) // the paste replaced any file's entries
      recordImport(summary)
      navigate(setupPath(event.id, 'check'))
    } catch (error) {
      setPasteFailure(messageOf(error))
      setBusy(false)
      setImporting(null)
    }
  }

  const lines = pastedLines(text).length
  // The plan's limit: it rises as soon as an Event Pass bought mid-setup refreshes the event.
  const maxLines = event.limits.entries
  return (
    <StepPage
      step="entries"
      eventId={event.id}
      title="Add your entries"
      intro="One row per person or ticket. Each row can win once per round."
      error={failure}
      busy={busy}
      continueLabel={importing === null ? undefined : `Importing ${counted(importing, 'entry', 'entries')}…`}
      back={setupPath(event.id, 'rounds')}
      onContinue={() => void proceed()}
    >
      {dropped && (
        <p className="callout callout--warning" role="status">
          <WarningIcon />
          <span>Choosing columns needs the file, and we don’t keep it once you leave this step or reload the page. Choose it again.</span>
        </p>
      )}
      {loaded ? (
        <p className="callout">
          <InfoIcon />
          <span>
            {loaded === 1 ? 'One entry is' : `${formatCount(loaded)} entries are`} loaded already. A new file or
            paste replaces {plural(loaded, 'it', 'them')}; Continue keeps {plural(loaded, 'it', 'them')}.
          </span>
        </p>
      ) : null}
      {loaded && overPlan(event, loaded) ? (
        <p className="callout callout--warning" role="status">
          <WarningIcon />
          <span>{loadedOverWords(event, loaded, payingNow(checkout))}</span>
        </p>
      ) : null}
      <div className="setup__columns">
        <DropZone
          accept={ACCEPT}
          note={`CSV, Excel (.xlsx) or TXT · ${planName(event)}: up to ${formatCount(event.limits.entries)} entries`}
          disabled={busy}
          reading={reading}
          onFile={(file) => void chooseFile(file)}
        />
        <PasteBox
          label={`Or paste up to ${formatCount(maxLines)} lines`}
          rows={6}
          value={text}
          maxLines={maxLines}
          helper={
            lines > 0 && lines <= maxLines
              ? `IDs ${autoIdRange(lines)} are given automatically. Your list has its own IDs? Upload a file.`
              : 'One entry per line. IDs are given automatically. Your list has its own IDs? Upload a file.'
          }
          error={pasteFailure ?? undefined}
          onChange={(change) => {
            setText(change.target.value)
            setPasteFailure(null)
          }}
        />
      </div>
    </StepPage>
  )
}
