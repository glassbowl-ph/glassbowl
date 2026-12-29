import { useCallback, useState } from 'react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router'

import {
  entriesExportUrl,
  type EventSummary,
  getEvent,
  getRoundState,
  listEntries,
  listRounds,
  type Round,
} from '../api'
import { DownloadIcon } from '../components/icons'
import { EventLoadFailed, PageLoading } from '../components/PageStatus'
import { Badge } from '../components/ui/Badge'
import { StatCard } from '../components/ui/controls'
import { buttonClass } from '../components/ui/buttonClass'
import { FingerprintChip } from '../components/ui/FingerprintChip'
import { useCrumb } from '../layouts/crumb'
import { formatShortDay } from '../lib/dates'
import { useLoaded } from '../lib/useLoaded'
import { auditPath, consolePath } from '../paths'
import { PlanBadge } from '../setup/PlanBadge'
import { roundSummary } from '../setup/rounds'
import { setupPath } from '../setup/steps'

import { EntryTable } from './EntryTable'
import { PrivateColumns } from './PrivateColumns'
import { PeopleSection } from './PeopleSection'
import '../setup/setup.css'
import './EventPage.css'
import { PageMain } from '../components/PageMain'

type Loaded = { event: EventSummary; rounds: Round[]; entries: number }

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
 * setup; once the list is locked in, it shows the list and the rounds, read-only. */
export function EventPage() {
  const { eventId = '' } = useParams()
  const [params] = useSearchParams()
  // Bumped to load the event again, after its private columns are deleted.
  const [version, setVersion] = useState(0)
  const load = useCallback(async (): Promise<Loaded> => {
    void version
    // The event first, so an event that can't be opened is one 404, not three.
    const event = await getEvent(eventId)
    const [rounds, page] = await Promise.all([listRounds(eventId), listEntries(eventId, { limit: 1 })])
    return { event, rounds, entries: page.total }
  }, [eventId, version])
  const { value: loaded, failed, error } = useLoaded(load)
  useCrumb(loaded?.event.name)

  if (failed) return <EventLoadFailed error={error} />
  if (!loaded) return <PageLoading>Loading the event…</PageLoading>

  const { event, rounds, entries } = loaded
  const frozen = event.frozen_at !== null
  const tabs = TABS.filter((tab) => tab.id !== 'people' || hasPeople(event))
  const asked = tabOf(params.get('tab'))
  const tab = tabs.some((t) => t.id === asked) ? asked : 'overview'
  // During setup the owner and operators work in the setup steps; People is the one tab they can open here.
  if (!frozen && tab !== 'people') {
    const step = rounds.length === 0 ? 'rounds' : entries === 0 ? 'entries' : 'lock'
    return <Navigate to={setupPath(event.id, step)} replace />
  }

  const about = [event.date && formatShortDay(event.date), event.organiser && `Run by ${event.organiser}`].filter(Boolean)
  return (
    <PageMain className="page event-page">
      <div className="event-page__heading">
        <div className="event-page__title">
          <h1 className="heading-1">{event.name}</h1>
          <PlanBadge event={event} />
        </div>
        {about.length > 0 && <p className="muted">{about.join(' · ')}</p>}
      </div>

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

      {tab === 'overview' && <Overview event={event} rounds={rounds} entries={entries} />}
      {tab === 'entries' && (
        <section className="event-page__section" aria-labelledby="entries-heading">
          <h2 id="entries-heading" className="heading-3">
            Entries
          </h2>
          {/* Keyed by version, so deleting the private columns reloads the table without their labels. */}
          <EntryTable
            key={version}
            eventId={event.id}
            actions={
              <a href={entriesExportUrl(event.id)} download className={buttonClass('secondary')}>
                <DownloadIcon />
                Download the ID list
              </a>
            }
          />
          <PrivateColumns event={event} entries={entries} onDeleted={() => setVersion((v) => v + 1)} />
        </section>
      )}
      {tab === 'rounds' && <Rounds rounds={rounds} />}
      {tab === 'people' && <PeopleSection key={event.id} event={event} />}
    </PageMain>
  )
}

/** Where the event stands: the list, how far the draw has got, the console and the public record. */
function Overview({ event, rounds, entries }: { event: EventSummary; rounds: Round[]; entries: number }) {
  const frozen = event.frozen_at !== null
  const load = useCallback(
    () => Promise.all(rounds.map((round) => getRoundState(event.id, round.number))),
    [event.id, rounds],
  )
  const { value: states, failed } = useLoaded(load)
  const drawn = states?.filter((state) => state.drawn >= state.winners).length
  return (
    <section className="event-page__section" aria-label="Overview">
      <div className="event-page__status">
        {frozen ? (
          <Badge kind="locked" />
        ) : (
          <Badge kind="neutral" size="small">
            Setting up
          </Badge>
        )}
        {event.pool_root && <FingerprintChip value={event.pool_root} label="list fingerprint" />}
      </div>
      <div className="setup__stats">
        <StatCard label="Entries" value={entries.toLocaleString('en-US')} />
        <StatCard
          label="Rounds drawn"
          value={drawn === undefined ? (failed ? '–' : '…') : `${drawn} of ${rounds.length}`}
          note={failed ? 'Didn’t load. Reload the page to try again.' : drawn === rounds.length && rounds.length > 0 ? 'All drawn' : undefined}
        />
      </div>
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

function Rounds({ rounds }: { rounds: Round[] }) {
  return (
    <section className="event-page__section" aria-labelledby="rounds-heading">
      <h2 id="rounds-heading" className="heading-3">
        Rounds
      </h2>
      {rounds.length === 0 ? (
        <p className="muted">No rounds yet.</p>
      ) : (
        <div className="rounds">
          {rounds.map((round) => (
            <div key={round.number} className="round-card">
              <div className="round-card__text">
                <h3 className="round-card__title">
                  Round {round.number} · {round.prize}
                </h3>
                <p className="small muted">{roundSummary(round)}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
