import type { LiveEvent, LiveEvents, LiveSlots } from '../api'
import { InfoIcon } from '../components/icons'
import { formatDayEnding, formatUntil } from '../lib/dates'

import { browserZone, todayIn } from './timeZones'
import { slotsFull } from './useLiveSlots'
import './LiveEventsNote.css'

/** "Autumn Fair holds a live slot until Mon 12 Apr, 17:00": ``zone`` is the clock the end is read in. An event
 * holds its slot to the end of its day even once all its rounds are drawn, so this never says the event is "live":
 * its ticket may say Finished. */
const holdsSlotUntil = (other: LiveEvent, zone: string | null) =>
  `${other.name} holds a live slot until ${formatUntil(other.live_until, zone)}`

/** What a full set of slots means, and that an Event Pass is outside them. */
function SlotRule({ full }: { full: boolean }) {
  return (
    <p>
      {full && 'Until a slot frees up, you can’t lock another free event. '}An Event Pass doesn’t use a slot.
    </p>
  )
}

/** Screen 3.6 on Free, before the checkbox: what locking this event uses of Free's live events, while one is
 * left. With none left, the lock step offers the Event Pass instead (``UpgradeCallout``). Every time comes from the
 * server and is shown in this event's time zone: this event's own end is a midnight there, so it's shown as a day;
 * another event's is a midnight in that event's zone, so it may be a clock time here (``formatUntil``). */
export function LiveEventsNote({
  live,
  timeZone,
  date,
}: {
  live: LiveEvents
  timeZone: string | null
  /** The event's date: when it's sooner than the day the event would stay live to (passed, say),
   * the note says why it's live that long anyway. */
  date: string | null
}) {
  const until = formatDayEnding(live.would_be_live_until, timeZone)
  const lastDay = todayIn(timeZone, new Date(new Date(live.would_be_live_until).getTime() - 1))
  // The server keeps a locked event live to the end of its date, but at least to the end of the day after locking.
  const why = date === lastDay ? '' : ', the day after you lock it: a locked event holds its slot at least that long'
  const left = live.cap - live.others.length - 1
  if (left > 0) {
    return (
      <div className="callout live-note">
        <InfoIcon />
        <div className="live-note__body">
          <p className="callout__strong">This will use 1 of your {live.cap} live events on Free.</p>
          <p>
            It holds the slot from when you lock it until the end of {until}
            {why}. Then the slot is free again.
          </p>
          <p>
            You’ll have {left} live {left === 1 ? 'event' : 'events'} left.
          </p>
        </div>
      </div>
    )
  }
  const [other] = live.others
  return (
    <div className="callout callout--warning live-note live-note--warning">
      <InfoIcon />
      <div className="live-note__body">
        <p className="callout__strong">This will use your last live event on Free.</p>
        {other && (
          <p>
            {holdsSlotUntil(other, timeZone)}. This one would hold the last slot until the end of {until}
            {why}.
          </p>
        )}
        <SlotRule full />
      </div>
    </div>
  )
}

/** Your events and New event on Free: how many of Free's live events are in use, and until when, so an owner can
 * see why a free event can't be locked yet. The server works them out (``live_events`` on ``GET /me``); each event's
 * end is a midnight in its own zone, so it's shown as this device's clock reads it. */
export function LiveEventsInUse({ live }: { live: LiveSlots }) {
  const used = live.others.length
  const full = slotsFull(live)
  const zone = browserZone()
  return (
    <div className={`callout live-note${full ? ' callout--warning live-note--warning' : ''}`}>
      <InfoIcon />
      <div className="live-note__body">
        <p className="callout__strong">
          {used} of your {live.cap} live events on Free in use.
        </p>
        {live.others.map((other) => (
          <p key={`${other.name} ${other.live_until}`}>{holdsSlotUntil(other, zone)}.</p>
        ))}
        <SlotRule full={full} />
      </div>
    </div>
  )
}
