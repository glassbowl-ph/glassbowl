import type { ReactNode } from 'react'

import { PageMain } from '../PageMain'
import { PublicFooter, PublicNav } from './PublicNav'

/** A public page: the public header, the page's main filling the room between it and the footer
 * (``className`` is the main's own), and the footer. ``wayIn={false}`` drops the header's Sign in and
 * Start free (on the sign-in page itself). Content columns inside use ``.public-inner``. */
export function PublicPage({ wayIn = true, className, children }: { wayIn?: boolean; className?: string; children: ReactNode }) {
  return (
    <div className="public-page">
      <PublicNav wayIn={wayIn} />
      <PageMain className={className}>{children}</PageMain>
      <PublicFooter />
    </div>
  )
}
