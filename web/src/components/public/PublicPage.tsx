import type { ReactNode } from 'react'

import { PageMain } from '../PageMain'
import { PublicFooter, PublicNav } from './PublicNav'

/** A public page: the public header, the page's main filling the room between it and the footer
 * (``className`` is the main's own), and the footer. ``wayIn={false}`` drops the header's Sign in and
 * Start free (on the sign-in page itself); ``header`` replaces the public header (the record's own
 * top bar), and ``wayIn`` then does nothing. Content columns inside use ``.public-inner``. */
export function PublicPage({
  wayIn = true,
  header,
  className,
  children,
}: {
  wayIn?: boolean
  header?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <div className="public-page">
      {header ?? <PublicNav wayIn={wayIn} />}
      <PageMain className={className}>{children}</PageMain>
      <PublicFooter />
    </div>
  )
}
