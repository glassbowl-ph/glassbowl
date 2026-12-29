import { BowlOutline } from '../../components/bowl/BowlOutline'
import { PlusIcon } from '../../components/icons'
import { EmptyState, ErrorPage, type PageLink } from '../../components/PageStatus'
import { MissedBall } from '../../components/public/MissedBall'
import { RecordLinkForm } from '../../components/public/RecordLinkForm'
import { Button } from '../../components/ui/Button'
import { Group } from './Group'
import './frames.css'

const ELSEWHERE: readonly PageLink[] = [
  { label: 'Check a draw', to: '/#check-a-draw' },
  { label: 'How it works', to: '/how-it-works' },
  { label: 'Pricing', to: '/pricing' },
  { label: 'FAQ', to: '/faq' },
]

/** Where a sample record-link form goes: nowhere, as this page is a catalogue. */
const stayHere = () => {}

/** The record link on its card, under a public record that isn't there. */
const recordLinkCard = (
  <div className="record-link-card">
    <RecordLinkForm label="Record link" onOpen={stayHere} />
  </div>
)

/** The whole-page states: an address with no page, a record that isn't there or didn't load, and
 * an empty list. */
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
            links={ELSEWHERE}
            figure={<MissedBall />}
          >
            The link may be mistyped, or the page has moved. If you were checking a draw, paste the record link instead, or scan
            the QR code on the projector.
          </ErrorPage>
        </div>
      </Group>
      <Group title="Error page · no record here">
        <div className="design-frame">
          <ErrorPage sample eyebrow="Public record" heading="No record at this address" aside={recordLinkCard}>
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
          >
            Glassbowl can’t be reached right now. The record is stored safely, and nothing in it can be changed or removed. Try
            again in a moment.
          </ErrorPage>
        </div>
      </Group>
      <Group title="Empty state">
        <EmptyState
          heading="No events yet"
          figure={<BowlOutline />}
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
    </>
  )
}
