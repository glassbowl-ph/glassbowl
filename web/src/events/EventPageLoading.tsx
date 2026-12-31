import { PageMain } from '../components/PageMain'
import { Skeleton } from '../components/PageStatus'
import { TicketStub } from '../components/ui/TicketStub'
import './EventPage.css'

/** The event page's shape while the event loads: the ticket, the tabs and a section, as
 * placeholders, so nothing jumps when it arrives. */
export function EventPageLoading({ sample = false }: { sample?: boolean }) {
  // A catalogue sample (/design) sits in the catalogue's main, so it is a named group instead.
  const Main = sample ? 'div' : PageMain
  return (
    <Main className="page event-page" role={sample ? 'group' : undefined} aria-busy="true" aria-label="Loading the event">
      <TicketStub stubAt="start" stackNarrow className="event-hero" stub={<Skeleton width={96} height={56} />}>
        <div className="event-hero__body">
          <Skeleton width="60%" height={44} />
          <Skeleton width={240} height={16} />
          <Skeleton width={320} height={24} />
        </div>
      </TicketStub>
      <div className="event-tabs">
        {[0, 1, 2].map((tab) => (
          <Skeleton key={tab} width={88} height={20} />
        ))}
      </div>
      <section className="event-page__section">
        <Skeleton width={200} height={28} />
        <Skeleton width="100%" height={160} />
      </section>
    </Main>
  )
}
