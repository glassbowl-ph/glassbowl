import { Bowl } from '../components/bowl/Bowl'
import type { BowlPhase } from '../components/bowl/engine'
import { useBowlReveal } from '../components/bowl/useBowlReveal'
import { WinnerBall } from '../components/bowl/WinnerBall'
import { publicRandomNumber, waitingLine } from '../components/draw/words'
import { ChevronDownIcon, RedrawIcon } from '../components/icons'
import { formatCount } from '../lib/counts'

/** The illustration's made-up batch: never a real event's. Public views show entry IDs only. */
const ENTRIES = 240
const FINGERPRINT = '9f3a…c21e'
const BEACON_ROUND = 24_815_903
const WINNERS = ['GB-0217', 'GB-0034', 'GB-0388'] as const
const RESERVES = ['GB-0189', 'GB-0012'] as const

export const STAGE_STEPS = 5

type StageLine = { state: 'locked' | 'waiting' | 'number' | 'drawn' | 'checked'; text: string }

/** What the stage says at each step. Nothing names the drand round before the batch is locked in. */
const LINES: readonly StageLine[] = [
  { state: 'locked', text: `List locked in · ${formatCount(ENTRIES)} entries · fingerprint ${FINGERPRINT}` },
  { state: 'waiting', text: waitingLine(BEACON_ROUND) },
  { state: 'number', text: `${capitalise(publicRandomNumber(BEACON_ROUND))} is in` },
  { state: 'drawn', text: `${WINNERS.length} winners and ${RESERVES.length} reserves, in locked-in order` },
  { state: 'checked', text: 'Re-run on this phone · same winners' },
]

/** The bowl at each step, by the motif rule: still, then shaking only while the batch waits for its
 * number, settled once it's in, then only the lift. */
const PHASES: readonly BowlPhase[] = ['idle', 'waiting', 'settling', 'revealing', 'revealing']

const CHECKS = [
  'Same list: the fingerprint matches',
  'Same public random number, signed by drand',
  `Same ${WINNERS.length} winners, in the same order`,
] as const

const REVEAL_STEP = 3
const CHECK_STEP = 4

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * How it works' illustration of one made-up batch, at the step being read: the list locked in, the
 * batch waiting (the bowl shakes), the number in (it settles), the winners lifted into gold slots
 * with the reserves beside them, and a phone's re-run. Labelled as not a real draw. Its own arrows
 * move between steps; `pool` changes when the page rewinds past the lift, for a fresh bowl.
 */
export function HowItWorksStage({
  step,
  pool,
  stepTitle,
  onStep,
  onReplay,
}: {
  step: number
  pool: number
  stepTitle: string
  onStep: (step: number) => void
  onReplay: () => void
}) {
  const drawKey = `explainer-${pool}`
  const reveal = useBowlReveal(drawKey)
  const lifted = step >= REVEAL_STEP
  const checked = step >= CHECK_STEP
  const line = LINES[step]
  return (
    <aside className="stage" data-step={step} aria-label="Illustration of a draw">
      <div className="stage__top">
        <span className="stage__tag">Illustration · not a real draw</span>
        <div className="stage__controls">
          <button
            type="button"
            className="stage__button stage__button--previous"
            aria-label="Previous step"
            disabled={step === 0}
            onClick={() => onStep(step - 1)}
          >
            <ChevronDownIcon size={16} />
          </button>
          <span className="stage__count">
            {step + 1} / {STAGE_STEPS}
          </span>
          <button
            type="button"
            className="stage__button stage__button--next"
            aria-label="Next step"
            disabled={step === STAGE_STEPS - 1}
            onClick={() => onStep(step + 1)}
          >
            <ChevronDownIcon size={16} />
          </button>
          <button type="button" className="stage__button" aria-label="Replay this step" disabled={step === 0} onClick={onReplay}>
            <RedrawIcon size={16} />
          </button>
        </div>
      </div>
      <p className="stage__caption">
        <span>
          Step {step + 1} of {STAGE_STEPS}
        </span>{' '}
        · {stepTitle}
      </p>
      <p className="stage__line" data-state={line.state} role="status">
        <span className="stage__dot" aria-hidden="true" />
        <span>{line.text}</span>
      </p>
      <div className="stage__bowl">
        <Bowl
          className="stage__fishbowl"
          entries={ENTRIES}
          phase={PHASES[step]}
          winners={lifted ? WINNERS : []}
          drawKey={drawKey}
          targetOf={reveal.targetOf}
          onLanded={reveal.onLanded}
          seed={31}
        />
      </div>
      <div className="stage__tray">
        <ol className="stage__winners" aria-label="Winners">
          {WINNERS.map((id, i) => {
            const landed = lifted && i < reveal.landed
            return (
              <li key={id} className={landed ? 'stage-slot stage-slot--won' : 'stage-slot'}>
                <span className="stage-slot__label">Winner {i + 1}</span>
                <WinnerBall landed={landed} ref={reveal.refFor(i)} className="stage-slot__ball" />
                <span className="stage-slot__id mono">{landed ? id : ''}</span>
              </li>
            )
          })}
        </ol>
        <div className={lifted && reveal.landed === WINNERS.length ? 'stage__reserves stage__reserves--shown' : 'stage__reserves'}>
          <span className="stage-slot__label">Reserves</span>
          <ol>
            {RESERVES.map((id, i) => (
              <li key={id} className="stage-reserve">
                <span className="stage-reserve__ball" aria-hidden="true" />
                <span className="mono">
                  {i + 1} · {id}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </div>
      <figure className="stage-receipt" aria-label="A check on a phone">
        <figcaption className="stage-receipt__head">
          <span>Re-run on this phone</span>
          <span>{checked ? 'all match' : 'not run yet'}</span>
        </figcaption>
        <ol>
          {CHECKS.map((check) => (
            <li key={check} className={checked ? 'stage-receipt__line stage-receipt__line--on' : 'stage-receipt__line'}>
              <span className="stage-receipt__tick" aria-hidden="true">
                ✓
              </span>
              <span className="stage-receipt__text">{check}</span>
            </li>
          ))}
        </ol>
      </figure>
    </aside>
  )
}
