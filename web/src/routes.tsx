import { Navigate, Outlet, type RouteObject, ScrollRestoration } from 'react-router'

import { AuditPage } from './audit/AuditPage'
import { ConsolePage } from './console/ConsolePage'
import { EventPage } from './events/EventPage'

import { AppLayout } from './layouts/AppLayout'
import { RequireAccount } from './layouts/RequireAccount'
import { Root, WithAccount, WithServer } from './layouts/Root'
import { Events } from './pages/Events'
import { Home } from './pages/Home'
import { NotFound } from './pages/NotFound'
import { PresenterPage } from './presenter/PresenterPage'
import { SignIn } from './pages/SignIn'
import { CheckStep } from './setup/CheckStep'
import { ColumnsStep } from './setup/ColumnsStep'
import { DetailsStep, NewEvent } from './setup/DetailsStep'
import { EntriesStep } from './setup/EntriesStep'
import { LockStep } from './setup/LockStep'
import { RoundsStep } from './setup/RoundsStep'
import { SetupLayout } from './setup/SetupLayout'
import { Pricing } from './pages/Pricing'
import { Check } from './pages/Check'
import { Faq } from './pages/Faq'
import { HowItWorks } from './pages/HowItWorks'
import { Dpa } from './pages/legal/Dpa'
import { Privacy } from './pages/legal/Privacy'
import { Terms } from './pages/legal/Terms'

export const routes: RouteObject[] = [
  // Every page sits in Root, which puts the skip link before it. ScrollRestoration opens each new
  // page at its top (or at the element its ``#hash`` names) and puts Back and Forward where the page
  // was left. It needs the data router, so it lives here, not in Root, which the pre-render (with no
  // router) uses too; it renders nothing and touches ``window`` only in effects.
  {
    element: (
      <Root>
        <ScrollRestoration />
        <Outlet />
      </Root>
    ),
    children: [
      // Internal: needs no account or server, so it sits outside the wake gate; rarely opened, so
      // loaded on demand, out of the main bundle.
      {
        path: '/design',
        lazy: async () => ({ Component: (await import('./pages/DesignPreview')).DesignPreview }),
      },
      // Public and static: need no account or server, so a visitor never wakes the API or database.
      { path: '/', element: <Home /> },
      // Pages serves the pre-rendered home.html at /home too (``/`` is rewritten to it), so the home
      // page renders there as well, and hydrates; its canonical URL stays ``/``.
      { path: '/home', element: <Home /> },
      { path: '/pricing', element: <Pricing /> },
      { path: '/how-it-works', element: <HowItWorks /> },
      // Opens a pasted record link without asking the API whether the record exists (/v/:eventId does).
      { path: '/check', element: <Check /> },
      { path: '/faq', element: <Faq /> },
      { path: '/privacy', element: <Privacy /> },
      { path: '/terms', element: <Terms /> },
      { path: '/dpa', element: <Dpa /> },
      {
        element: <WithServer />,
        children: [
          // The public record, for anyone: the presenter's QR code and proof strip link here (#22).
          { path: '/v/:eventId', element: <AuditPage /> },
          // Everything else asks who's signed in.
          {
            element: <WithAccount />,
            children: [
              { path: '/sign-in', element: <SignIn /> },
              {
                element: <RequireAccount />,
                children: [
                  // The projector, for an owner or operator: full screen, outside the app's frame (#21).
                  { path: '/events/:eventId/present', element: <PresenterPage /> },
                  {
                    element: <AppLayout />,
                    children: [
                      { path: '/events', element: <Events /> },
                      { path: '/events/new', element: <NewEvent /> },
                      { path: '/events/:eventId', element: <EventPage /> },
                      { path: '/events/:eventId/console', element: <ConsolePage /> },
                      {
                        path: '/events/:eventId/setup',
                        element: <SetupLayout />,
                        children: [
                          { index: true, element: <Navigate to="details" replace /> },
                          { path: 'details', element: <DetailsStep /> },
                          { path: 'entries', element: <EntriesStep /> },
                          { path: 'columns', element: <ColumnsStep /> },
                          { path: 'check', element: <CheckStep /> },
                          { path: 'rounds', element: <RoundsStep /> },
                          { path: 'lock', element: <LockStep /> },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      // Static too: an address that matches no page never wakes the API.
      { path: '*', element: <NotFound /> },
    ],
  },
]
