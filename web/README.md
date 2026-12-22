# Glassbowl web app

The React app: the organiser's app, the operator console, the presenter window and the public audit page. Vite, React, TypeScript and react-router; pnpm.

```sh
just web          # dev server on :5173, calling the API at VITE_API_URL (.env.development)
just check-web    # oxlint, tsc, vitest, production build
```

See [Web app](../docs/code/web.md) for the screens, code layout, design system, and build and deploy, and [Testing](../docs/code/testing.md#web-tests) for the tests. After changing `public/logo.svg`, run `pnpm icons` to regenerate the favicon and app icons, and commit them.
