import { useCallback, useState } from 'react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router'

import {
  entriesExportUrl,
  type EventSummary,
  getEvent,
  getRoundState,
  listRounds,
  type Round,
  type RoundState,
} from '../api'
import { DownloadIcon } from '../components/icons'
import { PageMain } from '../components/PageMain'
import { EventLoadFailed } from '../components/EventLoadFailed'
import { NumberBall } from '../components/public/NumberBall'
import { Badge } from '../components/ui/Badge'
import { buttonClass } from '../components/ui/buttonClass'
import { FingerprintChip } from '../components/ui/FingerprintChip'
import { TicketStub } from '../components/ui/TicketStub'
import { useCrumb } from '../layouts/crumb'
import { usePageTitle } from '../seo/title'
import { counted, formatCount } from '../lib/counts'
import { formatDayTime, formatShortDay } from '../lib/dates'
import { useLoaded } from '../lib/useLoaded'
import { currentRound, isComplete } from '../console/progress'
import { RoundProgress } from '../console/RoundProgress'
import { auditPath, consolePath } from '../paths'
import { PlanBadge } from '../setup/PlanBadge'
import { roundSummary } from '../setup/rounds'
import { setupPath } from '../setup/steps'

import { EntryCount } from './EntryCount'
import { EventPageLoading } from './EventPageLoading'
import { LockedNote } from './LockedNote'
import { EntryTable } from './EntryTable'
import { PeopleSection } from './PeopleSection'
import { PrivateColumns, PrivateDeletedNote } from './PrivateColumns'
import { nextInConsole } from './nextInConsole'
import '../setup/setup.css'
import './EventPage.css'

type Loaded = { event: EventSummary; rounds: Round[] }

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'entries', label: 'Entries' },
  { id: 'rounds', label: 'Rounds' },
  { id: 'people', label: 'People' },
] as const
type Tab = (typeof TABS)[number]['id']

/** The tab ``?tab=`` names, or Overview. */
function tabOf(param: string | null): Tab {
  return TABS.find((tab) => tab.id === param)?.id ?? 'overview'
}

/** Whether the event has a People tab: only on a plan with operators. */
const hasPeople = (event: EventSummary) => event.limits.max_operators > 0

/** An event's page. While the event is still being set up, it sends its owner or operator back into
 * setup; once the list is locked in, it shows the event as a ticket, then the list and the rounds,
 * read-only. Keyed by event, so another event's name never stands in its title or crumb while it
 * loads, or if it fails to. */
export function EventPage() {
  const { eventId = '' } = useParams()
  return <EventView key={eventId} eventId={eventId} />
}

function EventView({ eventId }: { eventId: string }) {
  // Bumped to load the event again, after its private columns are deleted.
  const [version, setVersion] = useState(0)
  // How many entries lost their private columns on this visit, for the note that says so.
  const [deleted, setDeleted] = useState<Deleted | null>(null)
  const load = useCallback(async (): Promise<Loaded> => {
    void version
    // The event first, so an event that can't be opened is one 404, not three.
    const event = await getEvent(eventId)
    return { event, rounds: await listRounds(eventId) }
  }, [eventId, version])
  const onDeleted = useCallback((count: number) => {
    setDeleted({ entries: count, focus: true })
    setVersion((v) => v + 1)
  }, [])
  // Focus goes to the note once, right after the deletion: not again when the tab is reopened.
  const onNoteFocused = useCallback(() => setDeleted((was) => was && { ...was, focus: false }), [])
  const { value: loaded, failed, error } = useLoaded(load)
  // Before the page's own title: the failure titles the tab itself.
  if (failed) return <EventLoadFailed error={error} />
  return (
    <EventShown
      eventId={eventId}
      loaded={loaded}
      version={version}
      deleted={deleted}
      onDeleted={onDeleted}
      onNoteFocused={onNoteFocused}
    />
  )
}

/** The private columns deleted on this visit: for how many entries, and whether the note that says
 * so is still to take focus. */
type Deleted = { entries: number; focus: boolean }

/** The event page while it loads and once it has. */
function EventShown({
  eventId,
  loaded,
  version,
  deleted,
  onDeleted,
  onNoteFocused,
}: {
  eventId: string
  loaded: Loaded | null
  version: number
  deleted: Deleted | null
  onDeleted: (count: number) => void
  onNoteFocused: () => void
}) {
  const [params] = useSearchParams()
  useCrumb(loaded?.event.name)
  usePageTitle(loaded?.event.name)
  const asked = tabOf(params.get('tab'))
  // During setup only People opens here (the rest send you to setup), so it's the only tab listed.
  const tabs = loaded
    ? TABS.filter((each) => (each.id === 'people' ? hasPeople(loaded.event) : loaded.event.frozen_at !== null))
    : TABS
  const tab = tabs.some((each) => each.id === asked) ? asked : 'overview'
  // Only a locked event shows them: one being set up goes back to setup.
  const showsRounds = loaded?.event.frozen_at != null && (tab === 'overview' || tab === 'rounds')
  const states = useOverviewRoundStates(eventId, loaded?.rounds ?? null, showsRounds)

  if (!loaded) return <EventPageLoading />

  const { event, rounds } = loaded
  const entries = event.entry_count
  const frozen = event.frozen_at !== null
  // During setup the owner and operators work in the setup steps; People is the one tab they can open here.
  if (!frozen && tab !== 'people') {
    const step = rounds.length === 0 ? 'rounds' : entries === 0 ? 'entries' : 'lock'
    return <Navigate to={setupPath(event.id, step)} replace />
  }

  return (
    <PageMain className="page event-page">
      <LockedNote event={event} />
      <EventHero event={event} entries={entries} />

      <nav className="event-tabs" aria-label="Event">
        {tabs.map(({ id, label }) => (
          <Link
            key={id}
            to={{ search: id === 'overview' ? '' : `?tab=${id}` }}
            replace
            className="event-tabs__tab"
            aria-current={tab === id ? 'page' : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>

      {tab === 'overview' && <Overview event={event} rounds={rounds} entries={entries} states={states} />}
      {tab === 'entries' && (
        <section className="event-page__section" aria-labelledby="entries-heading">
          <div className="event-page__section-head">
            <h2 id="entries-heading" className="heading-2">
              Entries
            </h2>
            <p className="small muted">{counted(entries, 'entry', 'entries')} · in the order they were locked in</p>
          </div>
          {deleted && <PrivateDeletedNote entries={deleted.entries} focus={deleted.focus} onFocused={onNoteFocused} />}
          {/* Keyed by version, so deleting the private columns reloads the table without their labels. */}
          <EntryTable
            key={version}
            eventId={event.id}
            showNames={event.private_deleted_at === null}
            actions={
              <a href={entriesExportUrl(event.id)} download className={buttonClass('secondary')}>
                <DownloadIcon />
                Download the ID list
              </a>
            }
          />
          <PrivateColumns event={event} entries={entries} onDeleted={onDeleted} />
        </section>
      )}
      {tab === 'rounds' && <Rounds eventId={event.id} rounds={rounds} states={states} />}
      {tab === 'people' && <PeopleSection key={event.id} event={event} />}
    </PageMain>
  )
}

/** The round states, loaded once a tab that shows them is opened, and kept while the page is. */
type States = { value: RoundState[] | null; failed: boolean }

function useOverviewRoundStates(eventId: string, rounds: Round[] | null, wanted: boolean): States {
  const [started, setStarted] = useState(false)
  if (wanted && rounds && !started) setStarted(true)
  // Keyed by the round numbers, not the array: loading the event again keeps what's loaded.
  const numbers = rounds?.map((round) => round.number).join(',') ?? ''
  const load = useCallback(
    (): Promise<RoundState[]> =>
      started
        ? Promise.all(numbers.split(',').filter(Boolean).map((number) => getRoundState(eventId, Number(number))))
        : new Promise<never>(() => {}),
    [eventId, numbers, started],
  )
  const { value, failed } = useLoaded(load)
  return { value, failed }
}

/** The event as a ticket: the entry count in the stub; the name, plan, date and organiser, and the
 * lock-in and fingerprint in the body. */
function EventHero({ event, entries }: { event: EventSummary; entries: number }) {
  const about = [event.date && formatShortDay(event.date), event.organiser && `Run by ${event.organiser}`].filter(Boolean)
  return (
    <TicketStub
      as="section"
      stubAt="start"
      stackNarrow
      className="event-hero"
      stub={<EntryCount entries={entries} limit={event.limits.entries} large />}
    >
      <div className="event-hero__body">
        <div className="event-hero__title">
          <h1 className="display">{event.name}</h1>
          <PlanBadge event={event} />
        </div>
        {about.length > 0 && <p className="muted">{about.join(' · ')}</p>}
        <div className="event-hero__status">
          {event.frozen_at ? (
            <Badge kind="locked" size="small">
              <span>
                <span>List locked in</span> · {formatDayTime(event.frozen_at, event.time_zone)}
              </span>
            </Badge>
          ) : (
            <Badge kind="neutral" size="small">
              Setting up
            </Badge>
          )}
          {event.pool_root && <FingerprintChip value={event.pool_root} label="list fingerprint" />}
        </div>
      </div>
    </TicketStub>
  )
}

/** Where the event stands: the list, how far the draw has got, the console and the public record. */
function Overview({ event, rounds, entries, states }: { event: EventSummary; rounds: Round[]; entries: number; states: States }) {
  const frozen = event.frozen_at !== null
  const drawn = states.value?.filter(isComplete).length
  const current = states.value ? currentRound(states.value) : undefined
  const next = states.value && nextInConsole(current)
  return (
    <section className="event-page__section" aria-label="Overview">
      <div className="event-stats">
        <div className="event-stat surface-card">
          <h2 className="label muted">Entries</h2>
          <p className="event-stat__value display">{formatCount(entries)}</p>
          {event.frozen_at && (
            <p className="small muted">In the order they were locked in on {formatDayTime(event.frozen_at, event.time_zone)}</p>
          )}
        </div>
        <div className="event-stat surface-card">
          <h2 className="label muted">Rounds drawn</h2>
          <p className="event-stat__value display">
            {drawn === undefined ? (states.failed ? '–' : '…') : drawn}
            <span className="event-stat__of muted"> of {rounds.length}</span>
          </p>
          {states.failed ? (
            <p className="small muted">Didn’t load. Reload the page to try again.</p>
          ) : (
            states.value && (
              <ul className="event-rounds-progress">
                {states.value.map((state) => (
                  <li key={state.number}>
                    <span className="event-rounds-progress__name">
                      Round {state.number} · {state.prize}
                    </span>
                    <RoundProgress round={state} current={current} />
                  </li>
                ))}
              </ul>
            )
          )}
        </div>
      </div>
      {next && (
        <p className="event-next">
          <b>Next in the console:</b> {next}
        </p>
      )}
      {frozen ? (
        <div className="event-page__actions">
          <Link to={consolePath(event.id)} className={buttonClass()}>
            Open console
          </Link>
          <Link to={auditPath(event.id)} className={buttonClass('secondary')}>
            View the public record
          </Link>
        </div>
      ) : (
        <p className="callout">This event is still being set up, so the list can still change.</p>
      )}
    </section>
  )
}

/** The rounds and how far each has got; once any hasn't started, a way to the console, where
 * rounds not started are changed after the lock. */
function Rounds({ eventId, rounds, states }: { eventId: string; rounds: Round[]; states: States }) {
  const current = states.value ? currentRound(states.value) : undefined
  const unstarted = states.value?.some((state) => state.batches.length === 0) ?? false
  return (
    <section className="event-page__section" aria-labelledby="rounds-heading">
      <h2 id="rounds-heading" className="heading-2">
        Rounds
      </h2>
      {rounds.length === 0 ? (
        <p className="muted">No rounds yet.</p>
      ) : (
        <ul className="event-rounds">
          {rounds.map((round) => {
            const state = states.value?.find((each) => each.number === round.number)
            return (
              <li key={round.number} className="round-row event-round surface-card">
                <NumberBall n={round.number} />
                <div className="round-row__text">
                  <h3 className="heading-3">
                    Round {round.number} · {round.prize}
                  </h3>
                  <p className="small muted">{roundSummary(round)}</p>
                </div>
                {state && (
                  <div className="round-row__end event-round__state">
                    <RoundProgress round={state} current={current} />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {unstarted && (
        <p className="small">
          <Link to={consolePath(eventId)}>Edit rounds not started in the console</Link>
        </p>
      )}
    </section>
  )
}
