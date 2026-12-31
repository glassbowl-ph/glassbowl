import { Link } from 'react-router'

import { ErrorPage } from '../components/PageStatus'
import { MissedBall } from '../components/public/MissedBall'
import { PublicPage } from '../components/public/PublicPage'
import { CHECK_A_DRAW, OTHER_PAGES } from '../components/public/sections'
import { buttonClass } from '../components/ui/buttonClass'
import { usePageTitle } from '../seo/title'
import './NotFound.css'

/** Screen 2.7 (404.html): any address that matches no page, between the public header and footer.
 * Static, so a mistyped link never wakes the API. */
export function NotFound() {
  usePageTitle('Page not found')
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
        links={OTHER_PAGES}
        figure={<MissedBall />}
      >
        The link may be mistyped, or the page has moved. If you were checking a draw, <Link to={CHECK_A_DRAW}>paste the record link</Link>{' '}
        instead, or scan the QR code on the projector.
      </ErrorPage>
    </PublicPage>
  )
}
