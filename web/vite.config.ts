/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const FONT_FILE = /\.(woff2?|ttf|otf|eot)(\?.*)?$/i

export default defineConfig({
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
  },
  test: {
    environment: 'jsdom',
    // Process CSS, so tests that read stylesheets (``?raw``) see their text, not an empty file.
    css: true,
  },
})
