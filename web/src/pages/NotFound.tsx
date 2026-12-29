import { Link } from 'react-router'

import { ErrorPage, type PageLink } from '../components/PageStatus'
import { MissedBall } from '../components/public/MissedBall'
import { PublicPage } from '../components/public/PublicPage'
import { CHECK_A_DRAW } from '../components/public/PublicNav'
import { buttonClass } from '../components/ui/buttonClass'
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
    <PublicPage className="public-inner not-found">
      <ErrorPage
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
    </PublicPage>
  )
}
