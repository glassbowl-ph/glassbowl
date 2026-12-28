import type { BatchDisplayStatus } from '../draw/words'

/** A batch's ball: its display status, or ``now`` for the batch being drawn. */
export type PipState = BatchDisplayStatus | 'now'

/** The most pips a row shows; the label carries the whole count. */
const MAX_PIPS = 12

/** A round's batches as a row of small balls, one per batch, with the words beside them ("4
 * batches drawn · 1 set aside"). The balls only echo the label, so screen readers read the label. */
export function ProgressPips({ pips, label }: { pips: readonly PipState[]; label: string }) {
  return (
    <span className="pips">
      <span className="pips__balls" aria-hidden="true">
        {pips.slice(0, MAX_PIPS).map((state, index) => (
          <span key={index} className={`pip pip--${state}`} />
        ))}
      </span>
      <span className="pips__label">{label}</span>
    </span>
  )
}
