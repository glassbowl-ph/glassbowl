/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const FONT_FILE = /\.(woff2?|ttf|otf|eot)(\?.*)?$/i

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react()],
  // The footer's © year, fixed at build time so the pre-rendered pages and the browser agree.
  define: { __BUILD_YEAR__: JSON.stringify(new Date().getFullYear()) },
  build: {
    // Browsers with native light-dark(). Below these, the minifier rewrites it into
    // --lightningcss-light/dark toggles, which resolve where a token is declared (:root), not
    // where it's used, so .theme-dark, .theme-light and the projector would take the page's theme.
    cssTarget: ['chrome123', 'edge123', 'firefox120', 'safari17.5'],
    // Never inline a font as a data: URL: the CSP's font-src 'self' blocks those (JetBrains
    // Mono's small cyrillic-ext subset was one). Other assets keep Vite's default limit.
    assetsInlineLimit: (filePath) => (FONT_FILE.test(filePath) ? false : undefined),
    // The client build only; the pre-render's SSR bundle needs neither (#126).
    ...(isSsrBuild
      ? {}
      : {
          // dist/.vite/manifest.json: the pre-render reads it to link each page's own chunk and
          // CSS, and to check which chunks each route can reach (scripts/prerender.mjs).
          manifest: true,
          rolldownOptions: {
            output: {
              // The bowl and the draw's words in one chunk, shared by the routes that show them
              // (home, the record, the console, the presenter, sign-in), not copied into each.
              // Only those modules: by default a group takes in what they import too (React, the
              // theme, the API), and the entry, which needs those, would then load the bowl. The
              // badge too: the draw's status badge uses it and it uses the draw's words, so in a
              // chunk of its own it and the bowl would import each other, and whichever ran first
              // would find the other's exports undefined (the build checks for such circles).
              codeSplitting: {
                groups: [
                  {
                    name: 'bowl',
                    test: /[\\/]src[\\/]components[\\/]((bowl|draw)[\\/]|ui[\\/]Badge\.tsx$)/,
                    includeDependenciesRecursively: false,
                  },
                ],
              },
            },
          },
        }),
  },
  test: {
    environment: 'jsdom',
    // Process CSS, so tests that read stylesheets (``?raw``) see their text, not an empty file.
    css: true,
  },
}))
