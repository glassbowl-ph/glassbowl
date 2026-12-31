import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { listRounds, type Round } from '../api'
import { PlusIcon } from '../components/icons'
import { NumberBall } from '../components/public/NumberBall'
import { Button } from '../components/ui/Button'
import { ProgressPips } from '../components/ui/ProgressPips'
import { batchesIn } from '../console/progress'
import { counted } from '../lib/counts'
import { messageOf } from '../lib/errorMessages'

import { useSetup } from './context'
import { RoundEditor, type RoundEditorHandle } from './RoundEditor'
import { roundSummary } from './rounds'
import { setupPath } from './steps'
import { StepPage } from './StepPage'
import { UpgradeCallout } from './UpgradeCallout'
import { paying } from './useCheckoutReturn'

/** A round's batches as pips, none drawn yet: "2 batches". */
function BatchPips({ round }: { round: Round }) {
  const batches = batchesIn(round)
  return (
    <ProgressPips
      pips={Array.from({ length: batches }, () => 'next' as const)}
      label={counted(batches, 'batch', 'batches')}
    />
  )
}

/** Which round is open for editing: its number, or ``'new'`` for one being added. */
type Editing = number | 'new' | null

/** Screen 3.2: one card per round (prize category); one open for editing at a time. */
export function RoundsStep() {
  const { event, checkout } = useSetup()
  const navigate = useNavigate()
  const [rounds, setRounds] = useState<Round[] | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const editor = useRef<RoundEditorHandle>(null)
  // After a save the editor is gone: focus goes to the saved round's heading, not to the page.
  const [justSaved, setJustSaved] = useState<number | null>(null)
  const headings = useRef(new Map<number, HTMLHeadingElement>())
  useEffect(() => {
    if (justSaved !== null) headings.current.get(justSaved)?.focus()
  }, [justSaved])

  useEffect(() => {
    let current = true
    listRounds(event.id)
      .then((found) => {
        if (!current) return
        setRounds(found)
        if (found.length === 0) setEditing('new')
      })
      .catch((error: unknown) => current && setFailure(messageOf(error)))
    return () => {
      current = false
    }
  }, [event.id])

  const saved = (round: Round) => {
    setRounds((all) => {
      const others = (all ?? []).filter((each) => each.number !== round.number)
      return [...others, round].sort((a, b) => a.number - b.number)
    })
    setEditing(null)
    setFailure(null)
    setJustSaved(round.number)
  }

  const proceed = async () => {
    setFailure(null)
    if (editing !== null) {
      // Continue saves the round being edited, as Save round would; if it can't, the editor says why.
      setBusy(true)
      const done = (await editor.current?.save()) ?? false
      if (done) navigate(setupPath(event.id, 'entries'))
      else setBusy(false)
    } else if (!rounds?.length) setFailure('Add at least one round.')
    else navigate(setupPath(event.id, 'entries'))
  }

  const nextNumber = (rounds?.at(-1)?.number ?? 0) + 1
  const atLimit = rounds !== null && event.limits.rounds !== null && rounds.length >= event.limits.rounds
  return (
    <StepPage
      step="rounds"
      eventId={event.id}
      title="Set up the rounds"
      intro="A round is one prize category. Its winners are drawn in batches, each locked in before its public random number exists."
      error={failure}
      busy={busy}
      continueDisabled={rounds === null}
      back={setupPath(event.id, 'details')}
      onContinue={() => void proceed()}
    >
      <div className="rounds">
        {rounds?.map((round) =>
          editing === round.number ? (
            <RoundEditor
              key={round.number}
              ref={editor}
              eventId={event.id}
              number={round.number}
              initial={round}
              focusOnOpen
              onSaved={saved}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <div key={round.number} className="round-row surface-card">
              <NumberBall n={round.number} size="large" />
              <div className="round-row__text">
                <h2
                  className="heading-3"
                  tabIndex={-1}
                  ref={(heading) => {
                    if (heading) headings.current.set(round.number, heading)
                    else headings.current.delete(round.number)
                  }}
                >
                  Round {round.number} · {round.prize}
                </h2>
                <p className="small muted">{roundSummary(round)}</p>
                <BatchPips round={round} />
              </div>
              <Button
                className="round-row__end"
                variant="ghost"
                size="small"
                disabled={editing !== null}
                aria-label={`Edit round ${round.number}`}
                onClick={() => {
                  setJustSaved(null)
                  setEditing(round.number)
                }}
              >
                Edit
              </Button>
            </div>
          ),
        )}
        {editing === 'new' && (
          <RoundEditor
            ref={editor}
            eventId={event.id}
            number={nextNumber}
            canCancel={Boolean(rounds?.length)}
            // Opened by Add a round, not on arriving at a step with no rounds yet.
            focusOnOpen={Boolean(rounds?.length)}
            onSaved={saved}
            onCancel={() => setEditing(null)}
          />
        )}
        {atLimit && editing === null && (
          <UpgradeCallout event={event} limit={{ kind: 'rounds' }} step="rounds" pending={paying(checkout)} />
        )}
        {rounds !== null && editing === null && !atLimit && (
          <div>
            <Button
              variant="secondary"
              onClick={() => {
                setJustSaved(null)
                setEditing('new')
              }}
            >
              <PlusIcon />
              Add a round
            </Button>
          </div>
        )}
      </div>
    </StepPage>
  )
}
