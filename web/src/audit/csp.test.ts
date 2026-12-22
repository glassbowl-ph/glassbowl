import { RELAYS } from './beacons'
import { expect, test } from 'vitest'

import headers from '../../public/_headers?raw'

test('the site’s CSP lets the check reach every drand relay', () => {
  const connect = /connect-src ([^;]+);/.exec(headers)?.[1]?.split(' ') ?? []
  for (const relay of RELAYS) expect(connect).toContain(`https://${relay}`)
})

test('the site’s CSP lets the presenter and setup load an organiser’s logo from the API', () => {
  const img = /img-src ([^;]+);/.exec(headers)?.[1]?.split(' ') ?? []
  expect(img).toContain('https://api.glassbowl.app') // VITE_API_URL in .env.production
})
