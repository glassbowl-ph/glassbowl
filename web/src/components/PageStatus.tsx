import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { PageMain } from './PageMain'
import { Button } from './ui/Button'

/** A placeholder block in the shape of what will load (Penpot's skeletons): no spinner, and
 * nothing jumps when the content arrives. */
export function Skeleton({ width, height = 16, round = false }: { width: number | string; height?: number; round?: boolean }) {
  return <span className={round ? 'skeleton skeleton--round' : 'skeleton'} style={{ width, height }} aria-hidden="true" />
}

/** A link to somewhere else worth trying, under an error page's panel. */
export type PageLink = { label: string; to: string }

type ErrorPageProps = {
  /** A small line above the heading, such as "Error 404" or "Public record". */
  eyebrow?: string
  heading: string
  /** The message's own heading, when it has one; without it the message reads as the lead. */
  title?: string
  children: ReactNode
  action?: ReactNode
  /** Under the actions: something to do instead, such as the record-link form. */
  aside?: ReactNode
  /** Shown as "Or try" links at the end. */
  links?: readonly PageLink[]
  /** A decorative picture beside the message (the bowl). */
  figure?: ReactNode
  /** A catalogue sample (/design): its heading is an ``h2`` and its message no alert, so the
   * catalogue keeps one ``h1`` and nothing announces on load. */
  sample?: boolean
}

/** Screens 2.7–2.9 and 6.6 in the 404 page's pattern: a large title, the message inline, then
 * one way on and somewhere else to try. Content only: the page around it supplies the ``<main>``
 * and its container (``AppErrorPage`` in the app's frame, ``PublicPage`` for the 404). */
export function ErrorPage({ eyebrow, heading, title, children, action, aside, links, figure, sample = false }: ErrorPageProps) {
  const Heading = sample ? 'h2' : 'h1'
  return (
    <div className={figure ? 'error-page error-page--figure' : 'error-page'}>
      <div className="error-page__message">
        {eyebrow && <p className="page-eyebrow">{eyebrow}</p>}
        <Heading className="hero">{heading}</Heading>
        <section className="error-page__panel" role={sample ? undefined : 'alert'} aria-label={title ?? heading}>
          {title && <h2 className="heading-3">{title}</h2>}
          <p className="error-page__lead">{children}</p>
        </section>
        {action && <div className="error-page__action">{action}</div>}
        {aside}
        {links && links.length > 0 && <OrTry links={links} />}
      </div>
      {figure && <div className="error-page__figure">{figure}</div>}
    </div>
  )
}

/** A route that failed to render: most often its code didn't download (a dropped connection, or a
 * deploy since the tab opened). The router shows it in place of the whole app (#126). */
export function PageLoadFailed() {
  return (
    <AppErrorPage
      heading="This page didn't load"
      action={<Button onClick={() => window.location.reload()}>Reload</Button>}
    >
      Check your connection, then reload the page.
    </AppErrorPage>
  )
}

/** An error page as a whole page in the app's frame: its main, in the app's page column. As a
 * catalogue sample (/design) it is the content alone, since the catalogue has its own main. */
export function AppErrorPage(props: ErrorPageProps) {
  if (props.sample) return <ErrorPage {...props} />
  return (
    <PageMain className="page">
      <ErrorPage {...props} />
    </PageMain>
  )
}

function OrTry({ links }: { links: readonly PageLink[] }) {
  return (
    <nav className="page-links" aria-label="Or try">
      <span className="page-links__lead">Or try</span>
      <ul>
        {links.map(({ label, to }) => (
          <li key={to}>
            <Link to={to}>{label}</Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** A list with nothing in it yet (your events, before the first): what goes here, and the one
 * action that fills it. */
export function EmptyState({
  heading,
  children,
  action,
  figure,
}: {
  heading: string
  children: ReactNode
  action: ReactNode
  figure?: ReactNode
}) {
  return (
    <section className="empty-state" aria-label={heading}>
      {figure && <div className="empty-state__figure">{figure}</div>}
      <h2 className="heading-2">{heading}</h2>
      <p className="muted">{children}</p>
      <div className="empty-state__action">{action}</div>
    </section>
  )
}

/** A page waiting for its data, when it has no skeleton of its own. */
export function PageLoading({ children }: { children: ReactNode }) {
  return (
    <PageMain className="page" aria-busy="true">
      <p className="muted">{children}</p>
    </PageMain>
  )
}
