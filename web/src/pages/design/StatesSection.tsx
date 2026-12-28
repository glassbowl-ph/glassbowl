import { Symbol } from '../../components/Logo'
import { PlusIcon } from '../../components/icons'
import { EmptyState, ErrorPage, type PageLink } from '../../components/PageStatus'
import { Button } from '../../components/ui/Button'
import { Group } from './Group'
import './frames.css'

const ELSEWHERE: readonly PageLink[] = [
  { label: 'Check a draw', to: '/#check-a-draw' },
  { label: 'How it works', to: '/how-it-works' },
  { label: 'Pricing', to: '/pricing' },
  { label: 'FAQ', to: '/faq' },
]

/** The whole-page states: an address with no page, a record that didn't load, and an empty list.
 * The symbol stands in for the bowl in the figure slot. */
export function StatesSection() {
  return (
    <>
      <Group title="Error page · not found">
        <div className="design-frame">
          <ErrorPage
            eyebrow="Error 404"
            heading="Page not found"
            title="We can’t find that page"
            action={<Button variant="secondary">Go to the home page</Button>}
            links={ELSEWHERE}
            figure={<Symbol size={96} />}
          >
            The link may be mistyped, or the page has moved. If you were checking a draw, paste the record link instead, or scan
            the QR code on the projector.
          </ErrorPage>
        </div>
      </Group>
      <Group title="Error page · couldn’t load">
        <div className="design-frame">
          <ErrorPage
            eyebrow="Public record"
            heading="We couldn’t load this record"
            title="Glassbowl can’t be reached right now"
            action={<Button>Try again</Button>}
          >
            The record is stored safely, and nothing in it can be changed or removed. Try again in a moment.
          </ErrorPage>
        </div>
      </Group>
      <Group title="Empty state">
        <EmptyState
          heading="No events yet"
          figure={<Symbol size={64} />}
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
