import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, Navigate, Outlet, useLocation, useParams } from 'react-router'

import { type EventSummary, getEvent, type ImportSummary } from '../api'
import { EventLoadFailed } from '../components/EventLoadFailed'
import { PageMain } from '../components/PageMain'
import { Skeleton } from '../components/PageStatus'
import { buttonClass } from '../components/ui/buttonClass'
import { TopbarActionsContext, useCrumb } from '../layouts/crumb'
import { fetchListSummary, type ListSummary } from '../events/listSummary'
import { eventPath } from '../paths'

import { importedList } from './ids'
import { type Setup, SetupContext, type Upload } from './context'
import { STEPS, type StepPath, stepNumber, stepsDoneBy } from './steps'
import './setup.css'

/** The setup steps of one event. Holds what the steps share (the event, a file being mapped) and
 * sends everyone to the event's page once the list is locked in. The owner and operators both set
 * events up; only the owner changes the event's details (``DetailsStep``) or buys a pass (#90).
 * Keyed by event, so nothing held for one event (a chosen file) carries over to another. */
export function SetupLayout() {
  const { eventId = '' } = useParams()
  return <EventSetup key={eventId} eventId={eventId} />
}

function EventSetup({ eventId }: { eventId: string }) {
  const [event, setEvent] = useState<EventSummary | null>(null)
  const [failure, setFailure] = useState<unknown>(null)
  const [upload, setUpload] = useState<Upload | null>(null)
  const [autoIds, setAutoIds] = useState<boolean | null>(null)
  const [list, setList] = useState<ListSummary | null>(null)
  const [listFailed, setListFailed] = useState(false)
  // Bumped by each import, so a read still on its way for the list before it is dropped.
  const [imports, setImports] = useState(0)
  // The furthest step opened here, so going back to an earlier step keeps the later ones done.
  const [reached, setReached] = useState(0)
  const reach = useCallback((step: StepPath) => setReached((n) => Math.max(n, stepNumber(step) - 1)), [])
  const { pathname } = useLocation()
  useCrumb(event?.name)
  const actionsSlot = useContext(TopbarActionsContext)

  useEffect(() => {
    let current = true
    getEvent(eventId)
      .then((found) => current && setEvent(found))
      .catch((error: unknown) => current && setFailure(error ?? new Error('unknown')))
    return () => {
      current = false
    }
  }, [eventId])

  // The list's size and first and last IDs come from the server once, for all the steps: on a direct
  // load, and again after an import that kept the file's IDs (the answer doesn't say them). A read
  // that failed is tried again on the next step, as each step used to read the list itself.
  const total = list?.total ?? event?.entry_count ?? 0
  const needsIds = event !== null && (list === null || (total > 0 && list.first === null))
  const retry = listFailed ? pathname : null
  useEffect(() => {
    if (!needsIds) return
    let current = true
    fetchListSummary(eventId)
      .then((found) => {
        if (!current) return
        setList(found)
        setListFailed(false)
      })
      .catch(() => current && setListFailed(true))
    return () => {
      current = false
    }
  }, [eventId, needsIds, total, imports, retry])

  const recordImport = useCallback((summary: Pick<ImportSummary, 'count' | 'auto_ids'>) => {
    setAutoIds(summary.auto_ids)
    setList(importedList(summary))
    setListFailed(false)
    setImports((n) => n + 1)
  }, [])

  const setup = useMemo<Setup | null>(
    () =>
      event && {
        event,
        setEvent,
        upload,
        setUpload,
        autoIds,
        // Until a step hears more, the size the event came with.
        list: list ?? { total: event.entry_count, first: null, last: null },
        listReady: !needsIds,
        listFailed,
        recordImport,
        doneThrough: Math.max(reached, stepsDoneBy(event, list?.total ?? event.entry_count)),
        reach,
      },
    [event, upload, autoIds, list, needsIds, listFailed, recordImport, reached, reach],
  )

  if (failure) return <EventLoadFailed error={failure} />
  if (!setup) return <SetupLoading />
  if (setup.event.frozen_at !== null) {
    return <Navigate to={eventPath(eventId)} replace />
  }
  return (
    <SetupContext value={setup}>
      {/* People can be invited while the event is still being set up, on a plan with operators. */}
      {actionsSlot &&
        setup.event.limits.max_operators > 0 &&
        createPortal(
          <Link to={`${eventPath(eventId)}?tab=people`} className={buttonClass('ghost', 'small')}>
            People
          </Link>,
          actionsSlot,
        )}
      <Outlet />
    </SetupContext>
  )
}

/** A setup step's shape while the event loads (``StepPage``): the stepper, the heading, a few
 * fields and the Your bowl card, as placeholders, so nothing jumps when the step arrives. */
function SetupLoading() {
  return (
    <PageMain className="page setup" aria-busy="true" aria-label="Loading the event">
      <div className="setup__layout">
        <div className="setup__main">
          <div className="stepper">
            {STEPS.map(({ path }) => (
              <Skeleton key={path} width={96} height={24} />
            ))}
          </div>
          <div className="setup__form">
            <div className="setup__heading">
              <Skeleton width={160} height={12} />
              <Skeleton width="70%" height={46} />
              <Skeleton width="90%" height={16} />
            </div>
            {[0, 1, 2].map((field) => (
              <Skeleton key={field} width="100%" height={64} />
            ))}
          </div>
        </div>
        <div className="your-bowl surface-card">
          <Skeleton width={80} height={12} />
          <Skeleton width="100%" height={200} />
        </div>
      </div>
    </PageMain>
  )
}
