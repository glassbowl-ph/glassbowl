import { ApiError } from '../../api'
import { DetailsFailed, RecordTitle, TicketCheckLoading } from '../../audit/RecordDetails'
import { Bowl } from '../../components/bowl/Bowl'
import { EventUnavailable, RemovedFromEvent, SomethingWentWrong } from '../../components/EventLoadFailed'
import { PlusIcon } from '../../components/icons'
import { EmptyState, ErrorPage } from '../../components/PageStatus'
import { MissedBall } from '../../components/public/MissedBall'
import { OTHER_PAGES } from '../../components/public/sections'
import { RecordLinkForm } from '../../components/public/RecordLinkForm'
import { StillBowl } from '../../components/public/StillBowl'
import { Button } from '../../components/ui/Button'
import { EventPageLoading } from '../../events/EventPageLoading'
import { SignInLoading } from '../../layouts/SignInLoading'
import { SetupLoading } from '../../setup/SetupLoading'
import { WakingUp } from '../../wake/WakeGate'
import { Group } from './Group'
import '../../audit/audit.css'
import './frames.css'

/** Where a sample record-link form goes: nowhere, as this page is a catalogue. */
const stayHere = () => {}

/** The record link on its card, under a public record that isn't there. */
const recordLinkCard = (
  <div className="record-link-card">
    <RecordLinkForm onOpen={stayHere} />
  </div>
)

/** A server failure as the API sends one, with its support reference. */
const SERVER_FAILURE = new ApiError(500, 'internal_error', 'something went wrong on our side', { reference: '7f3a-21c0' })

/** The whole-page states: an address with no page, an event that won't open, an operator no
 * longer on the event, a record that isn't there, didn't load or loaded only in part, pages
 * loading, waking the server, and an empty list. */
export function StatesSection() {
  return (
    <>
      <Group title="Error page · not found">
        <div className="design-frame">
          <ErrorPage
            sample
            eyebrow="Error 404"
            heading="Page not found"
            title="We can’t find that page"
            action={
              <Button variant="secondary" size="large">
                Go to the home page
              </Button>
            }
            links={OTHER_PAGES}
            figure={<MissedBall />}
          >
            The link may be mistyped, or the page has moved. If you were checking a draw, paste the record link instead, or scan
            the QR code on the projector.
          </ErrorPage>
        </div>
      </Group>
      <Group title="Error page · event not available">
        <div className="design-frame">
          <EventUnavailable sample />
        </div>
      </Group>
      <Group title="Error page · no longer on the event">
        <div className="design-frame">
          <RemovedFromEvent sample event="Spring Fair Raffle" owner="maria@example.org" />
        </div>
      </Group>
      <Group title="Error page · something went wrong">
        <div className="design-frame">
          <SomethingWentWrong sample error={SERVER_FAILURE} onRetry={stayHere} />
        </div>
      </Group>
      <Group title="Error page · no record here">
        <div className="design-frame">
          <ErrorPage
            sample
            eyebrow="Public record"
            heading="No record at this address"
            aside={recordLinkCard}
            figure={<MissedBall />}
          >
            The link may be mistyped, cut short, or from an old QR code. Paste the record link again, or scan the QR code on
            the projector.
          </ErrorPage>
        </div>
      </Group>
      <Group title="Error page · couldn’t load">
        <div className="design-frame">
          <ErrorPage
            sample
            eyebrow="Public record"
            heading="We couldn’t load this record"
            action={<Button size="large">Try again</Button>}
            aside={recordLinkCard}
            figure={<StillBowl />}
          >
            Glassbowl can’t be reached right now. The record is stored safely, and nothing in it can be changed or removed. Try
            again in a moment.
          </ErrorPage>
        </div>
      </Group>
      <Group title="Public record · details didn’t load">
        <div className="design-frame design-frame--padded">
          <div className="audit-head">
            <RecordTitle name={null} as="h2" />
          </div>
          <TicketCheckLoading />
          <div className="audit-status">
            <DetailsFailed retry={stayHere} retrying={false} />
          </div>
        </div>
      </Group>
      <Group title="Loading · the event page">
        <div className="design-frame design-frame--padded">
          <EventPageLoading sample />
        </div>
      </Group>
      <Group title="Loading · setup">
        <div className="design-frame design-frame--padded">
          <SetupLoading sample />
        </div>
      </Group>
      <Group title="Loading · taking you to sign in">
        <div className="design-frame design-frame--padded">
          <SignInLoading sample />
        </div>
      </Group>
      <Group title="Waking up · after 10 seconds">
        <div className="design-frame design-frame--padded">
          <WakingUp slow />
        </div>
      </Group>
      <Group title="Empty state">
        <EmptyState
          heading="No events yet"
          figure={<Bowl size="mark" entries={0} phase="idle" />}
          action={
            <Button>
              <PlusIcon />
              New event
            </Button>
          }
        >
          Create an event, upload your list of entries, and run a draw anyone can check. Free up to 1,000 entries.
        </EmptyState>
      </Group>
      <Group title="Alert with a way out · a list that didn’t load">
        <div className="alert alert--panel">
          <p>Your events didn’t load. Check your connection, then try again.</p>
          <Button variant="secondary" size="small">
            Retry
          </Button>
        </div>
      </Group>
    </>
  )
}
