import { LockIcon } from '../icons'
import { Badge, type BadgeKind } from './Badge'
import { shortHash } from './shortHash'
import type { Winner } from './winner'

export type { Winner } from './winner'

/** One winner, in gold: the only place besides the Event Pass where gold appears. */
export function WinnerCard({ eyebrow, winner }: { eyebrow: string; winner: Winner }) {
  return (
    <article className="card winner-card">
      <p className="card__eyebrow">{eyebrow}</p>
      <p className="winner-card__id">{winner.id}</p>
      {winner.label && <p className="winner-card__label">{winner.label}</p>}
    </article>
  )
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** A batch that's locked in, counting down to the drand round that will pick its winners. */
export function CountdownCard({ secondsLeft, detail }: { secondsLeft: number; detail: string }) {
  return (
    // Not a live region: it ticks every second. The console announces state changes instead.
    <article className="card countdown-card">
      <p className="card__eyebrow">
        <LockIcon />
        Locked in
      </p>
      <p className="countdown-card__time">Drawing in {clock(secondsLeft)}</p>
      <p className="countdown-card__detail">{detail}</p>
    </article>
  )
}

/** A drawn batch: its winners in committed order and the proof (fingerprint, random number). */
export function BatchResultCard({
  title,
  status = 'verified',
  winners,
  fingerprint,
  randomNumber,
}: {
  title: string
  status?: Extract<BadgeKind, 'verified' | 'void' | 'pending'>
  winners: readonly Winner[]
  fingerprint: string
  randomNumber: string
}) {
  return (
    <article className="card result-card">
      <header className="result-card__header">
        <h3 className="result-card__title">{title}</h3>
        <Badge kind={status} size="small" />
      </header>
      <dl className="result-card__winners">
        {winners.map((winner) => (
          <div key={winner.id} className="result-card__row">
            <dt>{winner.id}</dt>
            <dd>{winner.label ?? ''}</dd>
          </div>
        ))}
      </dl>
      <dl className="result-card__proof">
        <dt>fingerprint</dt>
        <dd title={fingerprint /* the whole hash, on hover */}>{shortHash(fingerprint)}</dd>
        <dt>random no.</dt>
        <dd>{randomNumber}</dd>
      </dl>
    </article>
  )
}
