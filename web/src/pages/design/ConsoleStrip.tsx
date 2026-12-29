import { useEffect, useState } from 'react'

import type { Batch, RevealMode, RoundState, Winner } from '../../api'
import { Button } from '../../components/ui/Button'
import { RoundList } from '../../console/RoundList'
import { RoundPanel } from '../../console/RoundPanel'
import { currentRound } from '../../console/progress'
import { useNow } from '../../lib/time'
import type { Theme } from '../../theme/theme'
import '../../console/console.css'
import './ConsoleStrip.css'

/** The demo event's list: 409 entries, Round 2 · Door prizes drawn up to batch 4. */
const ENTRIES = 409
const WAIT_MS = 5000

const entry = (id: string, label: string): Winner => ({ id, label })
const hash = (n: number) => n.toString(16).padStart(64, '0')

const drawn = (batch: number, beacon: number, winners: Winner[], at: number, more: Partial<Batch> = {}): Batch => ({
  round: 2,
  batch,
  status: 'REVEALED',
  batch_size: 3,
  beacon_round: beacon,
  reveal_at: new Date(Date.now() - at).toISOString(),
  commitment_hash: hash(beacon),
  winners,
  replacements: [],
  void_reason: null,
  commitment: { poolSize: 409, batchSize: 3, alternates: 2 },
  ...more,
})

const EARLIER: Batch[] = [
  drawn(1, 24815344, [entry('GB-0288', 'Aiko Tanaka'), entry('GB-0370', 'Daniel Reyes'), entry('GB-0397', 'Lena Kowalski')], 2_000_000),
  drawn(2, 24815520, [entry('GB-0049', 'Liam Novak'), entry('GB-0122', 'Hannah Becker'), entry('GB-0329', 'Grace Okonkwo')], 1_500_000, {
    replacements: [{ entry: entry('GB-0017', 'Door prize box'), replaced_by: entry('GB-0122', 'Hannah Becker'), reason: 'Not there when called' }],
  }),
  drawn(3, 24815690, [], 1_000_000, { status: 'VOIDED', void_reason: 'BeaconUnavailable' }),
  drawn(3, 24815903, [entry('GB-0151', 'Kofi Mensah'), entry('GB-0214', 'Isabel Cruz'), entry('GB-0301', 'J. Bautista')], 900_000),
]
const FOURTH = [entry('GB-0088', 'Table 4 – Santos family'), entry('GB-0242', 'Booth 12'), entry('GB-0019', 'Front desk')]

const ROUND_1: RoundState = {
  number: 1,
  prize: 'Grand prize',
  winners: 1,
  batch_size: 1,
  alternates: 1,
  prior_winners: 'EXCLUDE',
  live_view: true,
  reveal_mode: 'batch',
  drawn: 1,
  eligible: 408,
  batches: [{ ...drawn(1, 24815201, [entry('GB-0067', 'Marco Dela Cruz')], 3_000_000), round: 1, batch_size: 1 }],
}
const ROUND_2: RoundState = { ...ROUND_1, number: 2, prize: 'Door prizes', winners: 12, batch_size: 3, alternates: 2, drawn: 9, eligible: 398, batches: EARLIER }
const ROUND_3: RoundState = { ...ROUND_1, number: 3, prize: 'Raffle hampers', winners: 5, batch_size: 5, alternates: 5, drawn: 0, eligible: 395, batches: [] }

type Step = 'ready' | 'waiting' | 'drawn' | 'aside'

/** Round 2 as it stands at each step of batch 4. */
function round2(step: Step, revealAt: number): RoundState {
  const fourth = drawn(4, 24816120, [], 0, { reveal_at: new Date(revealAt).toISOString() })
  switch (step) {
    case 'waiting':
      return { ...ROUND_2, batches: [...EARLIER, { ...fourth, status: 'COMMITTED' }] }
    case 'drawn':
      return { ...ROUND_2, drawn: 12, eligible: 395, batches: [...EARLIER, { ...fourth, winners: FOURTH }] }
    case 'aside':
      return { ...ROUND_2, batches: [...EARLIER, { ...fourth, status: 'VOIDED', void_reason: 'Drawn for the wrong prize' }] }
    default:
      return ROUND_2
  }
}

/** The operator console's draw, from fixture data (no API): the rounds, the draw card with its
 * bowl, and the batches. Lock in counts down for 5 s, then lifts batch 4's winners into their rows. */
export function ConsoleStrip() {
  const [step, setStep] = useState<Step>('ready')
  const [revealAt, setRevealAt] = useState(0)
  const [selected, setSelected] = useState(2)
  const [mode, setMode] = useState<RevealMode>('batch')
  const [projectorTheme, setProjectorTheme] = useState<Theme>('dark')
  const now = useNow(step === 'waiting')

  useEffect(() => {
    if (step !== 'waiting') return
    const timer = setTimeout(() => setStep('drawn'), Math.max(0, revealAt - Date.now()))
    return () => clearTimeout(timer)
  }, [step, revealAt])

  const rounds = [ROUND_1, round2(step, revealAt), ROUND_3]
  const current = currentRound(rounds)
  const shown = rounds.find((round) => round.number === selected) ?? rounds[1]
  const lockIn = () => {
    setSelected(2)
    setRevealAt(Date.now() + WAIT_MS)
    setStep('waiting')
  }

  return (
    <section className="preview__console" aria-label="Operator console">
      <h2 className="label muted">Operator console · Spring Fair Raffle 2027 (fixture data)</h2>
      <div className="preview__row">
        <Button size="small" variant="secondary" onClick={() => setStep('ready')}>
          Ready for batch 4
        </Button>
        <Button size="small" variant="secondary" onClick={lockIn}>
          Lock in batch 4
        </Button>
        <Button size="small" variant="secondary" onClick={() => setStep('aside')}>
          Batch 4 set aside
        </Button>
      </div>
      <div className="preview__console-frame">
        <div className="console">
          <RoundList rounds={rounds} current={current} shown={shown} onSelect={setSelected} onEdit={() => {}} onAdd={() => {}} limitNote={null} />
          <main className="console__main">
            <RoundPanel
              eventId="spring-fair"
              round={shown}
              current={current}
              entries={ENTRIES}
              mode={mode}
              onMode={setMode}
              projectorTheme={projectorTheme}
              onProjectorTheme={setProjectorTheme}
              lockedAt={step === 'waiting' ? revealAt - WAIT_MS : undefined}
              now={now}
              presenter={null}
              onPresenterNext={() => {}}
              drawing={false}
              failure={null}
              onDraw={lockIn}
              onRedraw={() => {}}
              onVoid={() => setStep('aside')}
              onNext={setSelected}
              nextRound={rounds.find((round) => round.number > shown.number)?.number}
              amendable={shown.number === 2}
              offline={false}
              relocked={false}
            />
          </main>
        </div>
      </div>
    </section>
  )
}
