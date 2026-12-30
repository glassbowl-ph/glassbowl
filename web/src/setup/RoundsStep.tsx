import { useEffect, useState } from 'react'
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
import { RoundEditor } from './RoundEditor'
import { roundSummary } from './rounds'
import { setupPath } from './steps'
import { StepPage } from './StepPage'
import { CheckoutNote, UpgradeCallout } from './UpgradeCallout'
import { paying, useCheckoutReturn } from './useCheckoutReturn'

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
  const { event, setEvent } = useSetup()
  const checkout = useCheckoutReturn(event, setEvent)
  const navigate = useNavigate()
  const [rounds, setRounds] = useState<Round[] | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  const [failure, setFailure] = useState<string | null>(null)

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
  }

  const proceed = () => {
    // The first round, still unsaved, has nothing to go back to, so no Cancel to point to.
    if (editing === 'new' && !rounds?.length) setFailure('Save round 1 first.')
    else if (editing !== null) setFailure('Save or cancel the round you’re editing first.')
    else if (!rounds?.length) setFailure('Add at least one round.')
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
      continueDisabled={rounds === null}
      back={setupPath(event.id, 'details')}
      onContinue={proceed}
    >
      <CheckoutNote status={checkout} />
      <div className="rounds">
        {rounds?.map((round) =>
          editing === round.number ? (
            <RoundEditor
              key={round.number}
              eventId={event.id}
              number={round.number}
              initial={round}
              onSaved={saved}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <div key={round.number} className="round-row surface-card">
              <NumberBall n={round.number} size="large" />
              <div className="round-row__text">
                <h2 className="heading-3">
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
                onClick={() => setEditing(round.number)}
              >
                Edit
              </Button>
            </div>
          ),
        )}
        {editing === 'new' && (
          <RoundEditor
            eventId={event.id}
            number={nextNumber}
            canCancel={Boolean(rounds?.length)}
            onSaved={saved}
            onCancel={() => setEditing(null)}
          />
        )}
        {atLimit && editing === null && (
          <UpgradeCallout event={event} limit={{ kind: 'rounds' }} step="rounds" pending={paying(checkout)} />
        )}
        {rounds !== null && editing === null && !atLimit && (
          <div>
            <Button variant="secondary" onClick={() => setEditing('new')}>
              <PlusIcon />
              Add a round
            </Button>
          </div>
        )}
      </div>
    </StepPage>
  )
}
