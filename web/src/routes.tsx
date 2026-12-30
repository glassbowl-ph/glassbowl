import { Navigate, Outlet, type RouteObject, ScrollRestoration } from 'react-router'

import { PageLoadFailed } from './components/PageStatus'
import { RequireAccount } from './layouts/RequireAccount'
import { Root, WithAccount, WithServer } from './layouts/Root'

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
    // A page whose chunk fails to download, or that throws, shows this, not the router's own page.
    errorElement: <PageLoadFailed />,
    children: [
      // Every page is ``lazy``, so each route downloads only its own code (#126): a phone opening a
      // public record or /check never fetches the console, the presenter or setup. ``main.tsx``
      // loads the page the first address matches before the router starts, so a pre-rendered page
      // hydrates at once, with no fallback. The layouts above and the wake gate stay in the entry.
      // A new page's modules also go in ``ROUTE_MODULES`` (``routeChunks.ts``), which the build
      // checks.
      // Internal: needs no account or server, so it sits outside the wake gate.
      {
        path: '/design',
        lazy: async () => ({ Component: (await import('./pages/DesignPreview')).DesignPreview }),
      },
      // Public and static: need no account or server, so a visitor never wakes the API or database.
      { path: '/', lazy: async () => ({ Component: (await import('./pages/Home')).Home }) },
      // Pages serves the pre-rendered home.html at /home too (``/`` is rewritten to it), so the home
      // page renders there as well, and hydrates; its canonical URL stays ``/``.
      { path: '/home', lazy: async () => ({ Component: (await import('./pages/Home')).Home }) },
      { path: '/pricing', lazy: async () => ({ Component: (await import('./pages/Pricing')).Pricing }) },
      {
        path: '/how-it-works',
        lazy: async () => ({ Component: (await import('./pages/HowItWorks')).HowItWorks }),
      },
      // Opens a pasted record link without asking the API whether the record exists (/v/:eventId does).
      { path: '/check', lazy: async () => ({ Component: (await import('./pages/Check')).Check }) },
      { path: '/faq', lazy: async () => ({ Component: (await import('./pages/Faq')).Faq }) },
      { path: '/privacy', lazy: async () => ({ Component: (await import('./pages/legal/Privacy')).Privacy }) },
      { path: '/terms', lazy: async () => ({ Component: (await import('./pages/legal/Terms')).Terms }) },
      { path: '/dpa', lazy: async () => ({ Component: (await import('./pages/legal/Dpa')).Dpa }) },
      {
        element: <WithServer />,
        children: [
          // The public record, for anyone: the presenter's QR code and proof strip link here (#22).
          {
            path: '/v/:eventId',
            lazy: async () => ({ Component: (await import('./audit/AuditPage')).AuditPage }),
          },
          // Everything else asks who's signed in.
          {
            element: <WithAccount />,
            children: [
              { path: '/sign-in', lazy: async () => ({ Component: (await import('./pages/SignIn')).SignIn }) },
              {
                element: <RequireAccount />,
                children: [
                  // The projector, for an owner or operator: full screen, outside the app's frame (#21).
                  {
                    path: '/events/:eventId/present',
                    lazy: async () => ({ Component: (await import('./presenter/PresenterPage')).PresenterPage }),
                  },
                  {
                    lazy: async () => ({ Component: (await import('./layouts/AppLayout')).AppLayout }),
                    children: [
                      { path: '/events', lazy: async () => ({ Component: (await import('./pages/Events')).Events }) },
                      { path: '/events/new', lazy: async () => ({ Component: (await import('./setup/DetailsStep')).NewEvent }) },
                      {
                        path: '/events/:eventId',
                        lazy: async () => ({ Component: (await import('./events/EventPage')).EventPage }),
                      },
                      {
                        path: '/events/:eventId/console',
                        lazy: async () => ({ Component: (await import('./console/ConsolePage')).ConsolePage }),
                      },
                      {
                        path: '/events/:eventId/setup',
                        lazy: async () => ({ Component: (await import('./setup/SetupLayout')).SetupLayout }),
                        children: [
                          { index: true, element: <Navigate to="details" replace /> },
                          { path: 'details', lazy: async () => ({ Component: (await import('./setup/DetailsStep')).DetailsStep }) },
                          { path: 'entries', lazy: async () => ({ Component: (await import('./setup/EntriesStep')).EntriesStep }) },
                          { path: 'columns', lazy: async () => ({ Component: (await import('./setup/ColumnsStep')).ColumnsStep }) },
                          { path: 'check', lazy: async () => ({ Component: (await import('./setup/CheckStep')).CheckStep }) },
                          { path: 'rounds', lazy: async () => ({ Component: (await import('./setup/RoundsStep')).RoundsStep }) },
                          { path: 'lock', lazy: async () => ({ Component: (await import('./setup/LockStep')).LockStep }) },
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
      { path: '*', lazy: async () => ({ Component: (await import('./pages/NotFound')).NotFound }) },
    ],
  },
]
