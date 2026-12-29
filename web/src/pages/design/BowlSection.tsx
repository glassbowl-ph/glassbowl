import { useState } from 'react'

import { Bowl } from '../../components/bowl/Bowl'
import { BowlStill } from '../../components/bowl/BowlStill'
import type { BowlPhase } from '../../components/bowl/engine'
import { useBowlReveal } from '../../components/bowl/useBowlReveal'
import { WinnerBall } from '../../components/bowl/WinnerBall'
import { ProjectorWinnerGrid } from '../../components/presenter/Projector'
import { Button } from '../../components/ui/Button'
import type { Winner } from '../../components/ui/cards'
import type { Theme } from '../../theme/theme'
import { Group } from './Group'
import { GRID, WINNERS } from './samples'
import './BowlSection.css'

const ENTRIES = 409
const TWELVE: readonly Winner[] = [...GRID, { id: 'GB-0151', label: 'Choir' }, { id: 'GB-0214', label: 'Table 2' }]

/** A demo draw for one bowl: lock in (it shakes), the number arrives (it settles and lifts
 * `winners` into their targets), reset (a new pool). The same steps as a real batch. */
function useDemoDraw(winners: readonly Winner[], initial: BowlPhase = 'idle') {
  const [phase, setPhase] = useState<BowlPhase>(initial)
  const [round, setRound] = useState(0)
  const drawKey = `demo-${round}`
  const reveal = useBowlReveal(drawKey)
  const revealed = phase === 'revealing' || phase === 'done' ? winners.map((winner) => winner.id) : []
  return {
    phase,
    drawKey,
    reveal,
    revealed,
    lockIn: () => setPhase('waiting'),
    arrive: () => setPhase('revealing'),
    reset: () => {
      setPhase('idle')
      setRound((n) => n + 1)
    },
  }
}

type DemoDraw = ReturnType<typeof useDemoDraw>

function DrawButtons({ draw, arrives }: { draw: DemoDraw; arrives: string }) {
  return (
    <div className="preview__row">
      <Button size="small" onClick={draw.lockIn} disabled={draw.phase !== 'idle'}>
        Lock in
      </Button>
      <Button size="small" variant="secondary" onClick={draw.arrive} disabled={draw.phase !== 'waiting'}>
        {arrives}
      </Button>
      <Button size="small" variant="ghost" onClick={draw.reset}>
        Reset
      </Button>
    </div>
  )
}

/** A projector stage (dark, or light with gold tiles) whose bowl shrinks to make room for the
 * tiles it lifts the demo draw's winners into. */
function StageBowl({ draw, theme, label }: { draw: DemoDraw; theme: Theme; label?: string }) {
  return (
    <div className={theme === 'light' ? 'projector projector--light preview__bowl-frame' : 'projector preview__bowl-frame'}>
      <div className="projector__stage">
        <ProjectorWinnerGrid winners={WINNERS} landed={(i) => i < draw.reveal.landed} ballRef={draw.reveal.refFor} />
        <Bowl
          size="stage"
          entries={ENTRIES}
          phase={draw.phase}
          winners={draw.revealed}
          drawKey={draw.drawKey}
          targetOf={draw.reveal.targetOf}
          onLanded={draw.reveal.onLanded}
          scheme={theme}
          label={label}
        />
      </div>
    </div>
  )
}

/** The projector's stage, in the column's theme. */
function StageDemo({ theme }: { theme: Theme }) {
  const draw = useDemoDraw(WINNERS)
  return (
    <Group title="Stage · lifts 3 winners into projector tiles">
      <DrawButtons draw={draw} arrives="Number arrives · 3 winners" />
      <StageBowl draw={draw} theme={theme} label={`${ENTRIES} entries in the bowl`} />
    </Group>
  )
}

/** The console's panel bowl, lifting 12 winners into a grid of slots. */
function PanelDemo({ theme }: { theme: Theme }) {
  const draw = useDemoDraw(TWELVE)
  return (
    <Group title="Panel · lifts 12 winners into slots">
      <DrawButtons draw={draw} arrives="Number arrives · 12 winners" />
      <div className="preview__bowl-panel">
        <Bowl
          entries={ENTRIES}
          phase={draw.phase}
          winners={draw.revealed}
          drawKey={draw.drawKey}
          targetOf={draw.reveal.targetOf}
          onLanded={draw.reveal.onLanded}
          scheme={theme}
        />
        <ol className="preview__bowl-slots">
          {TWELVE.map((winner, i) => (
            <li key={winner.id}>
              <WinnerBall landed={i < draw.reveal.landed} size="small" ref={draw.reveal.refFor(i)} />
              <span className="mono">{i < draw.reveal.landed ? winner.id : '—'}</span>
            </li>
          ))}
        </ol>
      </div>
    </Group>
  )
}

/** The bowl in each size and phase, driven by real buttons, in the column's theme. */
export function BowlSection({ theme }: { theme: Theme }) {
  return (
    <>
      <StageDemo theme={theme} />
      <PanelDemo theme={theme} />
      <Group title="Mark · still">
        <div className="preview__row">
          <Bowl size="mark" entries={ENTRIES} phase="idle" scheme={theme} />
          <Bowl size="mark" entries={12} phase="idle" scheme={theme} seed={5} />
        </div>
        <p className="muted">
          With reduced motion the bowl doesn’t shake, and winners fade in at their tiles instead of
          flying there.
        </p>
      </Group>
      <Group title="Drawn still · no canvas (how it works' step pictures)">
        <div className="preview__row">
          <BowlStill />
          <BowlStill size={72} />
        </div>
      </Group>
    </>
  )
}

/** One projector, dark or light (gold tiles), replaying a reveal into its tiles. */
function ProjectorReveal({ theme }: { theme: Theme }) {
  const draw = useDemoDraw(WINNERS, 'done')
  return (
    <Group title={`Projector · ${theme}`}>
      <div className="preview__row">
        <Button size="small" variant="secondary" onClick={() => (draw.phase === 'idle' ? draw.lockIn() : draw.reset())}>
          {draw.phase === 'idle' ? 'Lock in' : 'Reset'}
        </Button>
        <Button size="small" variant="secondary" onClick={draw.arrive} disabled={draw.phase !== 'waiting'}>
          Number arrives
        </Button>
      </div>
      <StageBowl draw={draw} theme={theme} />
    </Group>
  )
}

/** The stage bowl on a dark and a light projector, whatever the page's theme. */
export function BowlProjectors() {
  return (
    <section className="preview__projector preview__bowl-projectors theme-dark" aria-label="The bowl on the projector">
      <h2 className="label muted">The bowl on the projector · dark and light</h2>
      <ProjectorReveal theme="dark" />
      <ProjectorReveal theme="light" />
    </section>
  )
}
