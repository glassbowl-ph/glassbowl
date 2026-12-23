import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'

import { importPaste, importUpload, inspectUpload, listEntries } from '../api'
import { DropZone } from '../components/ui/controls'
import { pastedLines } from '../components/ui/pasted'
import { PasteBox } from '../components/ui/TextField'
import { messageOf } from '../lib/errorMessages'

import { useSetup } from './context'
import { autoIdRange } from './ids'
import { planName } from './plan'
import { setupPath } from './steps'
import { StepPage } from './StepPage'

const ACCEPT = '.csv,.xlsx,.txt,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** Screen 3.3: upload a file, or paste a short list. */
export function EntriesStep() {
  const { event, setUpload, setAutoIds } = useSetup()
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [loaded, setLoaded] = useState<number | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [pasteFailure, setPasteFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let current = true
    listEntries(event.id, { limit: 1 })
      .then((page) => current && setLoaded(page.total))
      .catch(() => current && setLoaded(null))
    return () => {
      current = false
    }
  }, [event.id])

  const chooseFile = async (file: File) => {
    setBusy(true)
    setFailure(null)
    try {
      const inspection = await inspectUpload(event.id, file)
      if (inspection.format === 'txt') {
        // One entry per line: there are no columns to choose.
        const summary = await importUpload(event.id, file, { id_column: null, label_column: null, sheet: null })
        setUpload(null)
        setAutoIds(summary.auto_ids)
        navigate(setupPath(event.id, 'check'))
        return
      }
      setUpload({ file, inspection })
      navigate(setupPath(event.id, 'columns'))
    } catch (error) {
      setFailure(messageOf(error))
      setBusy(false)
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
    try {
      const summary = await importPaste(event.id, text)
      setUpload(null) // the paste replaced any file's entries
      setAutoIds(summary.auto_ids)
      navigate(setupPath(event.id, 'check'))
    } catch (error) {
      setPasteFailure(messageOf(error))
      setBusy(false)
    }
  }

  const lines = pastedLines(text).length
  return (
    <StepPage
      step="entries"
      eventId={event.id}
      title="Add your entries"
      intro="One row per person or ticket. Each row can win once per round."
      error={failure}
      busy={busy}
      back={setupPath(event.id, 'rounds')}
      onContinue={() => void proceed()}
    >
      {loaded ? (
        <p className="callout">
          {loaded === 1 ? 'One entry is' : `${loaded.toLocaleString('en-US')} entries are`} loaded already. A new file or paste
          replaces {loaded === 1 ? 'it' : 'them'}; Continue keeps {loaded === 1 ? 'it' : 'them'}.
        </p>
      ) : null}
      <div className="setup__columns">
        <DropZone
          accept={ACCEPT}
          note={`CSV, Excel (.xlsx) or TXT · ${planName(event)}: up to ${event.limits.entries.toLocaleString('en-US')} entries`}
          disabled={busy}
          onFile={(file) => void chooseFile(file)}
        />
        <PasteBox
          label="Or paste up to 10 lines"
          rows={6}
          value={text}
          helper={
            lines > 0 && lines <= 10
              ? `IDs ${autoIdRange(lines)} are given automatically. More than 10? Upload a file.`
              : 'One entry per line. IDs are given automatically. More than 10? Upload a file.'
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
