import { useNavigate } from 'react-router'

import { entriesExportUrl } from '../api'
import { DownloadIcon, VerifiedIcon, WarningIcon } from '../components/icons'
import { buttonClass } from '../components/ui/buttonClass'
import { StatCard } from '../components/ui/controls'
import { formatCount } from '../lib/counts'

import { useList, useSetup } from './context'
import { EntryStubs } from './EntryStubs'
import { IdRange } from './IdRange'
import { OversizedRounds } from './OversizedRounds'
import { overPlan, passCovers, planName } from './plan'
import { oversizedRounds } from './rounds'
import { setupPath } from './steps'
import { StepPage } from './StepPage'
import { CheckoutNote, UpgradeCallout } from './UpgradeCallout'
import { paying as payingNow, useCheckoutReturn } from './useCheckoutReturn'
import { useRounds } from './useRounds'

/** Screen 3.5: the list the draw will use, with the ID-to-row download. */
export function CheckStep() {
  const { event, setEvent, upload, autoIds } = useSetup()
  const navigate = useNavigate()
  const { summary, failed } = useList()
  // A round too large is only warned about here (the lock refuses it), so a failed load says nothing.
  const { rounds } = useRounds(event.id)
  const checkout = useCheckoutReturn(event, setEvent)
  const empty = summary?.total === 0
  const over = summary !== null && overPlan(event, summary.total)
  const paying = payingNow(checkout) // no second "Buy" meanwhile
  const limit = formatCount(event.limits.entries)
  const oversized = summary && !empty && rounds ? oversizedRounds(summary.total, rounds) : []

  return (
    <StepPage
      step="check"
      eventId={event.id}
      title="Check the IDs"
      intro="This is the list the draw will use. Download it to tell people their numbers before the event."
      error={
        failed ? 'The list didn’t load. Reload the page to try again.' : empty ? 'Add your entries first.' : null
      }
      continueDisabled={!summary || empty || over}
      back={setupPath(event.id, upload ? 'columns' : 'entries')}
      footnote={
        over &&
        (paying
          ? 'Your payment is on its way to us.'
          : passCovers(event, summary.total)
          ? event.role === 'owner'
            ? 'Buy an Event Pass or use a smaller list to continue.'
            : 'Ask the owner for an Event Pass, or use a smaller list to continue.'
          : 'Use a smaller list to continue.')
      }
      onContinue={() => navigate(setupPath(event.id, 'lock'))}
    >
      <CheckoutNote status={checkout} />
      {over && (
        <UpgradeCallout event={event} limit={{ kind: 'entries', total: summary.total }} step="check" pending={paying} />
      )}
      <OversizedRounds eventId={event.id} oversized={oversized} />
      <div className="setup__stats">
        <StatCard
          label="Entries"
          value={summary ? formatCount(summary.total) : '…'}
          tone={over ? 'warning' : undefined}
          icon={over ? <WarningIcon /> : undefined}
          note={
            over
              ? `Over the ${planName(event)} limit of ${limit}`
              : summary && `${planName(event)} plan: up to ${limit}`
          }
        />
        <StatCard
          label="IDs"
          value={summary?.first && summary.last ? <IdRange first={summary.first} last={summary.last} /> : '…'}
          note={autoIds === null ? undefined : autoIds ? 'In file order' : 'From your file'}
        />
        <StatCard
          label="Duplicates"
          value="None"
          tone="verified"
          icon={<VerifiedIcon />}
          note="Every ID is unique"
        />
      </div>
      <EntryStubs
        eventId={event.id}
        actions={
          <>
            <a href={entriesExportUrl(event.id)} download className={buttonClass('secondary')}>
              <DownloadIcon />
              Download the ID list
            </a>
            <p className="small muted">A CSV with each ID and its row in your file.</p>
          </>
        }
      />
    </StepPage>
  )
}
