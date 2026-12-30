import { formatCount, plural } from '../lib/counts'

import './EntryCount.css'

/** A ticket's stub on the organiser's pages: how many entries the list has, against what the plan
 * takes ("409 entries of 3,000"). ``large`` for the event page's hero. */
export function EntryCount({ entries, limit, large = false }: { entries: number; limit: number; large?: boolean }) {
  return (
    <span className={large ? 'entry-count entry-count--large' : 'entry-count'}>
      <span className="entry-count__number">{formatCount(entries)}</span>{' '}
      <span className="entry-count__unit">{plural(entries, 'entry', 'entries')}</span>{' '}
      <span className="entry-count__of">of {formatCount(limit)}</span>
    </span>
  )
}
