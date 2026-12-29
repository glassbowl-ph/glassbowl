import { useState } from 'react'

import { Lockup, Symbol } from '../../components/Logo'
import { ArrowLeftIcon, PlusIcon } from '../../components/icons'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { BatchResultCard, CountdownCard, WinnerCard } from '../../components/ui/cards'
import { FingerprintChip } from '../../components/ui/FingerprintChip'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { PasteBox, TextField } from '../../components/ui/TextField'
import { Group } from './Group'
import { FINGERPRINT, WINNERS } from './samples'

const REVEAL_MODES = [
  { value: 'batch', label: 'Whole batch' },
  { value: 'one', label: 'One at a time' },
] as const

/** The semantic colours, grouped as backgrounds, then text and lines, then roles. */
const SWATCHES = [
  'bg',
  'card',
  'band',
  'surface',
  'well',
  'border',
  'text',
  'muted',
  'faint',
  'aside',
  'aside-tint',
  'aside-line',
  'primary',
  'primary-tint',
  'accent',
  'verified',
  'void',
  'pending',
  'info',
]

/** The tokens and base components, as they stand before the revamp's new pieces. */
export function Foundations({ theme }: { theme: string }) {
  return (
    <>
      <Colours />
      <Type />
      <Buttons theme={theme} />
      <Inputs />
      <BadgesAndChips />
      <Cards />
      <Logo />
    </>
  )
}

function Colours() {
  return (
    <Group title="Colour">
      <div className="preview__swatches">
        {SWATCHES.map((name) => (
          <span key={name} className="preview__swatch">
            <span className={`preview__chip preview__chip--${name}`} />
            <span className="caption">{name}</span>
          </span>
        ))}
      </div>
      <div className="preview__band">
        <p>Text on a band</p>
        <p className="muted">Muted on a band</p>
        <p className="faint">Faint on a band</p>
      </div>
    </Group>
  )
}

function Type() {
  return (
    <Group title="Type">
      <p className="hero">Hero 40–64</p>
      <p className="display">Display 40</p>
      <p className="heading-1">Heading 1 · 32</p>
      <p className="heading-2">Heading 2 · 24</p>
      <p className="heading-3">Heading 3 · 20</p>
      <p>Body 16: the raffle draw that proves itself.</p>
      <p className="small muted">Small 14, muted</p>
      <p className="small faint">Small 14, faint</p>
      <p className="label">Label 12</p>
      <p className="mono">mono 9f3a71c0…c21e · round 12483201 · GB-0042</p>
    </Group>
  )
}

function Buttons({ theme }: { theme: string }) {
  const [mode, setMode] = useState<'batch' | 'one'>('batch')
  return (
    <Group title="Buttons">
      <div className="preview__row">
        <Button>Draw batch 3</Button>
        <Button variant="secondary">Download ID list</Button>
        <Button variant="ghost">Cancel</Button>
        <Button variant="danger">Void batch</Button>
        <Button variant="danger-outline">Delete private data now</Button>
        <Button disabled>Draw batch 3</Button>
      </div>
      <div className="preview__row">
        <Button size="small">Open console</Button>
        <Button variant="secondary">
          <ArrowLeftIcon />
          Back
        </Button>
        <Button>
          <PlusIcon />
          New event
        </Button>
        <SegmentedControl label="Reveal mode" name={`mode-${theme}`} options={REVEAL_MODES} value={mode} onChange={setMode} />
      </div>
    </Group>
  )
}

function Inputs() {
  const [pasted, setPasted] = useState('Table 4 – Santos family\nTable 7 – Reyes\nVolunteer desk\nDoor prize box')
  return (
    <Group title="Inputs">
      <div className="preview__grid">
        <TextField label="Event name" defaultValue="Spring Fair Raffle 2027" />
        <TextField label="Public ID column" placeholder="Ticket number" />
        <TextField label="Public ID column" defaultValue="Ticket number" error="Duplicate IDs in rows 14 and 52." />
      </div>
      <PasteBox
        label="Paste entries · one per line, up to 10"
        helper="IDs E-1 to E-4 are assigned automatically. More than 10? Upload a CSV, Excel or TXT file."
        value={pasted}
        onChange={(event) => setPasted(event.target.value)}
      />
    </Group>
  )
}

function BadgesAndChips() {
  return (
    <Group title="Badges and chips">
      <div className="preview__row">
        <Badge kind="verified" />
        <Badge kind="void" />
        <Badge kind="pending" />
        <Badge kind="redraw">Redraw · no-show</Badge>
        <Badge kind="live" />
        <Badge kind="free" />
        <Badge kind="pass" />
        <FingerprintChip value={FINGERPRINT} />
      </div>
      <div className="preview__row">
        <Badge kind="locked" size="small" />
        <Badge kind="neutral" size="small">
          Setting up
        </Badge>
        <Badge kind="verified" size="small">
          Finished · all checked
        </Badge>
      </div>
    </Group>
  )
}

function Cards() {
  return (
    <Group title="Cards">
      <div className="preview__cards">
        <BatchResultCard title="Round 2 · Batch 3" winners={WINNERS} fingerprint={FINGERPRINT} randomNumber="12,483,201" />
        <CountdownCard secondsLeft={7} detail="Locked in at 14:02:11. The random number arrives in 7 seconds." />
        <WinnerCard eyebrow="Winner · Round 2" winner={WINNERS[0]} />
      </div>
    </Group>
  )
}

function Logo() {
  return (
    <Group title="Logo">
      <div className="preview__row">
        <Symbol size={64} />
        <Symbol size={32} />
        <Lockup />
      </div>
    </Group>
  )
}
