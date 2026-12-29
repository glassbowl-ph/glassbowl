import { Link } from 'react-router'

import { Bowl } from '../components/bowl/Bowl'
import { WinnerBall } from '../components/bowl/WinnerBall'
import { ErrorPage, type PageLink } from '../components/PageStatus'
import { CHECK_A_DRAW, PublicFooter, PublicNav } from '../components/public/PublicNav'
import { buttonClass } from '../components/ui/buttonClass'
import '../layouts/AppLayout.css'
import './NotFound.css'

/** Somewhere else worth trying: the public pages, as 404.html lists them. */
const ELSEWHERE: readonly PageLink[] = [
  { label: 'Check a draw', to: CHECK_A_DRAW },
  { label: 'How it works', to: '/how-it-works' },
  { label: 'Pricing', to: '/pricing' },
  { label: 'FAQ', to: '/faq' },
]

/** Screen 2.7 (404.html): any address that matches no page, between the public header and footer.
 * Static, so a mistyped link never wakes the API. */
export function NotFound() {
  return (
    <>
      <PublicNav />
      <ErrorPage
        className="not-found"
        eyebrow="Error 404"
        heading="Page not found"
        title="We can’t find that page"
        action={
          <Link to="/" className={buttonClass('secondary', 'large')}>
            Go to the home page
          </Link>
        }
        links={ELSEWHERE}
        figure={<MissedBall />}
      >
        The link may be mistyped, or the page has moved. If you were checking a draw, <Link to={CHECK_A_DRAW}>paste the record link</Link>{' '}
        instead, or scan the QR code on the projector.
      </ErrorPage>
      <PublicFooter />
    </>
  )
}

/** A still bowl with one gold ball resting on the floor beside it: the one that missed. Nothing
 * moves, so it costs nothing and reads the same with reduced motion. */
export function MissedBall() {
  return (
    <figure className="not-found__figure">
      <div className="not-found__scene">
        <Bowl size="mark" phase="idle" entries={40} className="not-found__bowl" />
        <WinnerBall landed size="large" className="not-found__ball" />
      </div>
      <figcaption className="not-found__tag">This one missed the bowl.</figcaption>
    </figure>
  )
}
