import { Badge, type BadgeKind } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { type PipState, ProgressPips } from '../../components/ui/ProgressPips'
import { TicketStub } from '../../components/ui/TicketStub'
import { Stepper } from '../../setup/Stepper'
import { Group } from './Group'

const BADGE_KINDS: BadgeKind[] = ['verified', 'drawn', 'void', 'aside', 'pending', 'redraw', 'live', 'free', 'pass', 'locked']

const PIP_STATES: PipState[] = ['drawn', 'now', 'locked', 'aside', 'mismatch', 'next']

/** The small shared pieces: badges, progress pips, ticket stubs and the setup stepper. */
export function PiecesSection() {
  return (
    <>
      <Badges />
      <Pips />
      <Tickets />
      <Steppers />
    </>
  )
}

function Badges() {
  return (
    <Group title="Badges">
      <div className="preview__row">
        {BADGE_KINDS.map((kind) => (
          <Badge key={kind} kind={kind} />
        ))}
        <Badge kind="neutral">Setting up</Badge>
      </div>
      <div className="preview__row">
        {BADGE_KINDS.map((kind) => (
          <Badge key={kind} kind={kind} size="small" />
        ))}
      </div>
    </Group>
  )
}

function Pips() {
  return (
    <Group title="Progress pips">
      <ProgressPips pips={PIP_STATES} label="Every state: drawn, now, locked in, set aside, doesn’t match, next" />
      <ProgressPips pips={['drawn', 'drawn', 'aside', 'drawn', 'locked']} label="3 batches drawn · 1 set aside · 1 locked in" />
      <ProgressPips pips={Array.from({ length: 16 }, () => 'next')} label="16 batches · not started (12 pips shown)" />
    </Group>
  )
}

function Tickets() {
  return (
    <Group title="Ticket stubs">
      <TicketStub stub={<EntryCount />}>
        <p className="heading-3">Spring Fair Raffle 2027</p>
        <p className="small muted">Stub at the end · plain</p>
      </TicketStub>
      <TicketStub stubAt="start" stub={<EntryCount />}>
        <p className="heading-3">Autumn Fair Raffle 2027</p>
        <p className="small muted">Stub at the start · plain</p>
      </TicketStub>
      <TicketStub stubAt="start" stackNarrow stub={<EntryCount />}>
        <p className="heading-3">Spring Fair Raffle 2027</p>
        <p className="small muted">Stub at the start, on top on a phone (the event page’s hero)</p>
      </TicketStub>
      <TicketStub tone="primary" stub={<span className="label">PASS</span>}>
        <p className="heading-3">Event Pass</p>
        <p className="small muted">Stub at the end · primary</p>
      </TicketStub>
      <TicketStub stubAt="foot" tone="primary" stub={<Button size="small">Buy the Event Pass</Button>}>
        <p className="heading-3">$9 per event</p>
        <p className="small muted">Stub at the foot · primary</p>
      </TicketStub>
      <div className="preview__band">
        <TicketStub stubAt="foot" stub={<span className="small muted">Notches cut in the band’s colour</span>} onBand>
          <p className="heading-3">On a band</p>
        </TicketStub>
      </div>
    </Group>
  )
}

function EntryCount() {
  return (
    <>
      <span className="heading-2">409</span>
      <span className="caption muted">entries</span>
    </>
  )
}

function Steppers() {
  return (
    <Group title="Setup stepper">
      <Stepper current="details" />
      <Stepper current="columns" />
      <Stepper current="complete" />
    </Group>
  )
}
