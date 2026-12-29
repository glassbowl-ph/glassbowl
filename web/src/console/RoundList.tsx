import { memo } from 'react'

import type { RoundState } from '../api'
import { PlusIcon } from '../components/icons'
import { Button } from '../components/ui/Button'
import { ProgressPips } from '../components/ui/ProgressPips'
import { SelectField } from '../components/ui/TextField'

import { pipsOf, progressLabel, progressOf, setAsideIn } from './progress'

/** The round's place in the draw, as a row of batch balls with its words beside them: "Batch 2 of
 * 4 · drawn · 1 set aside". */
function RoundProgress({ round, current }: { round: RoundState; current: RoundState | undefined }) {
  const aside = setAsideIn(round)
  const label = progressLabel(progressOf(round, current)) + (aside > 0 ? ` · ${aside} set aside` : '')
  return <ProgressPips pips={pipsOf(round, current)} label={label} />
}

/** The console's rounds: a list beside the panel, or on a narrow screen a select above it. A round
 * that hasn't started (no batch, not even a voided one) can still be edited (#90). Memoised: the
 * draw card's landings don't touch it. */
export const RoundList = memo(function RoundList({
  rounds,
  current,
  shown,
  onSelect,
  onEdit,
  onAdd,
  limitNote,
}: {
  rounds: RoundState[]
  current: RoundState | undefined
  shown: RoundState | undefined
  onSelect: (number: number) => void
  onEdit: (round: RoundState) => void
  onAdd: () => void
  /** Said under Add round at the plan's round limit. */
  limitNote: string | null
}) {
  return (
    <nav className="console__rounds" aria-labelledby="rounds-heading">
      <h2 id="rounds-heading" className="label muted">
        Rounds
      </h2>
      <ul className="console__round-list">
        {rounds.map((round) => (
          <li key={round.number} className="round-item">
            <button
              type="button"
              className="round-link"
              aria-current={round.number === shown?.number ? 'true' : undefined}
              onClick={() => onSelect(round.number)}
            >
              <span className="round-link__name">
                Round {round.number} · {round.prize}
              </span>
              <span className="round-link__status">
                <RoundProgress round={round} current={current} />
              </span>
            </button>
            {round.batches.length === 0 && (
              <button
                type="button"
                className="round-item__edit"
                aria-label={`Edit round ${round.number}`}
                onClick={() => onEdit(round)}
              >
                Edit
              </button>
            )}
          </li>
        ))}
      </ul>
      {shown && (
        <div className="console__round-select">
          <SelectField
            label="Round"
            value={String(shown.number)}
            options={rounds.map((round) => ({ value: String(round.number), label: `Round ${round.number} · ${round.prize}` }))}
            onChange={(change) => onSelect(Number(change.target.value))}
          />
          <span className="round-link__status">
            <RoundProgress round={shown} current={current} />
          </span>
          {shown.batches.length === 0 && (
            <Button variant="ghost" size="small" onClick={() => onEdit(shown)}>
              Edit round
            </Button>
          )}
        </div>
      )}
      <Button variant="ghost" size="small" className="console__add" onClick={onAdd}>
        <PlusIcon />
        Add round
      </Button>
      {limitNote && <p className="small muted">{limitNote}</p>}
    </nav>
  )
})
