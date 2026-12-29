import { type ReactNode, useRef } from 'react'

import type { BatchStatus } from '../api'
import { Bowl } from '../components/bowl/Bowl'
import { useBatchBowl } from '../components/bowl/useBatchBowl'
import { WinnerBall } from '../components/bowl/WinnerBall'
import { type DrawLineState, DrawStatusLine, IllustrationTag } from '../components/draw/DrawStatusLine'
import { numberInLine, waitingLine } from '../components/draw/words'
import { ChevronDownIcon, RedrawIcon } from '../components/icons'
import { Receipt, ReceiptChecks } from '../components/public/Receipt'
import { counted, formatCount } from '../lib/counts'
import { useOnScreen } from '../lib/useOnScreen'
import { DEMO_BATCH, DEMO_LIST } from './demoEvent'

/** The illustration's batch: the one home's demo also draws (demoEvent.ts), made up and never a
 * real event's. Public views show entry IDs only. */
const ENTRIES = DEMO_LIST.entries
const FINGERPRINT = DEMO_LIST.fingerprint
const { beaconRound: BEACON_ROUND, winners: WINNERS, reserves: RESERVES } = DEMO_BATCH
const SEED = 31

export const STAGE_STEPS = 5
/** The step whose winners lift: rewinding past it starts a fresh bowl. */
export const REVEAL_STEP = 3
const CHECK_STEP = 4

type Stage = { state: DrawLineState; text: ReactNode; status: BatchStatus | null; due: boolean }

/** Each step: what the stage says, and the batch the bowl shows, by the motif rule (still, then
 * shaking only while the batch waits for its number, settled once it's in, then only the lift).
 * Nothing names the drand round before the batch is locked in. */
const STAGES: readonly Stage[] = [
  {
    state: 'locked',
    // The fingerprint never breaks across lines.
    text: (
      <>
        List locked in · {counted(ENTRIES, 'entry', 'entries')} · fingerprint <span className="nowrap">{FINGERPRINT}</span>
      </>
    ),
    status: null,
    due: false,
  },
  { state: 'waiting', text: waitingLine(BEACON_ROUND), status: 'COMMITTED', due: false },
  { state: 'number', text: numberInLine(BEACON_ROUND), status: 'COMMITTED', due: true },
  {
    state: 'drawn',
    text: `${counted(WINNERS.length, 'winner', 'winners')} and ${counted(RESERVES.length, 'reserve', 'reserves')}, in locked-in order`,
    status: 'REVEALED',
    due: true,
  },
  { state: 'checked', text: 'Re-run on this phone · same winners', status: 'REVEALED', due: true },
]

const CHECKS = [
  'Same list: the fingerprint matches',
  'Same public random number, signed by drand',
  `Same ${formatCount(WINNERS.length)} winners, in the same order`,
] as const

/**
 * How it works' illustration of the demo event's batch, at the step being read: the list locked in, the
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
  const ref = useRef<HTMLElement>(null)
  const onScreen = useOnScreen(ref) ?? false
  const stage = STAGES[step]
  const lifted = step >= REVEAL_STEP
  const checked = step >= CHECK_STEP
  const batch = useBatchBowl({
    drawKey: `explainer-${pool}`,
    status: stage.status,
    due: stage.due,
    pool: ENTRIES,
    winners: lifted ? WINNERS : [],
    replay: true,
  })
  return (
    <aside ref={ref} className="stage" data-step={step} aria-label="Illustration of a draw">
      <div className="stage__top">
        <IllustrationTag />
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
      <DrawStatusLine state={stage.state} live={onScreen} status className="stage__line">
        {stage.text}
      </DrawStatusLine>
      <div className="stage__bowl">
        <Bowl className="stage__fishbowl" {...batch.bowl} seed={SEED} />
      </div>
      <div className="stage__tray">
        <ol className="stage__winners" aria-label="Winners">
          {WINNERS.map((id, i) => {
            const landed = lifted && batch.hasLanded(i)
            return (
              <li key={id} className={landed ? 'stage-slot stage-slot--won' : 'stage-slot'}>
                <span className="stage-slot__label">Winner {i + 1}</span>
                <WinnerBall landed={landed} ref={batch.refFor(i)} className="stage-slot__ball" />
                <span className="stage-slot__id mono">{landed ? id : ''}</span>
              </li>
            )
          })}
        </ol>
        <div className={lifted && batch.landed === WINNERS.length ? 'stage__reserves stage__reserves--shown' : 'stage__reserves'}>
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
      <Receipt
        compact
        label="A check on a phone"
        head={['Re-run on this phone', checked ? 'all match' : 'not run yet']}
        print={checked ? 'printing' : 'blank'}
      >
        <ReceiptChecks lines={CHECKS} />
      </Receipt>
    </aside>
  )
}
