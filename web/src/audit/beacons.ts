/** Fetching drand's beacons for the Verify button, the host's half of the check: the Rust core
 * names the rounds and judges each relay's answer, the page fetches them. The same rule as the
 * native glassbowl-verify (``crates/glassbowl-verify/src/beacons.rs``):
 *
 * - up to ``ROUNDS_IN_FLIGHT`` rounds at a time, the next starting as soon as one settles;
 * - each round asks one relay, in turn (round i starts at ``RELAYS[i % 4]``), and the next relay
 *   only once that one fails (no answer, an error, or an answer the core doesn't take as drand's)
 *   or hasn't answered within ``HEDGE_AFTER_MS``;
 * - the first genuine answer settles the round, and its other requests are dropped;
 * - once a round has failed on every relay (drand is out of reach, a blocked network say), no new
 *   rounds start; the check falls back on the bundle's own signed copies. */

/** quicknet's chain, as ``glassbowl_draw.drand.CHAIN_HASH``. */
export const CHAIN_HASH = '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971'
/** drand's relays, the same in every verifier; ``web/public/_headers`` allows exactly these. */
export const RELAYS = ['api.drand.sh', 'api2.drand.sh', 'api3.drand.sh', 'drand.cloudflare.com'] as const

export const ROUNDS_IN_FLIGHT = 8
export const HEDGE_AFTER_MS = 500
export const RELAY_TIMEOUT_MS = 5000

/** Where a relay serves ``round``. */
export const beaconUrl = (relay: string, round: number) => `https://${relay}/${CHAIN_HASH}/public/${round}`

/** Genuine beacons held so far: the core's ``Beacons``, which keeps an answer only if it's drand's
 * genuine beacon for that round (a relay can withhold a beacon, never forge one). */
export type BeaconStore = {
  accept(round: bigint, answer: Uint8Array): boolean
  has(round: bigint): boolean
}

/** Fetch every round in ``rounds`` that ``store`` doesn't hold yet into it. Rounds no relay serves
 * are left out; the check then falls back on the bundle's own signed copies. */
export async function fetchBeacons(rounds: readonly number[], store: BeaconStore, fetcher: typeof fetch): Promise<void> {
  const wanted = rounds.filter((round) => !store.has(BigInt(round)))
  let next = 0
  let outOfReach = false
  const worker = async () => {
    while (!outOfReach && next < wanted.length) {
      const i = next++
      if (!(await fromRelays(wanted[i]!, i, store, fetcher))) outOfReach = true
    }
  }
  await Promise.all(Array.from({ length: Math.min(ROUNDS_IN_FLIGHT, wanted.length) }, worker))
}

/** Ask the relays for ``round`` one at a time from ``RELAYS[first % 4]``, the next one after a
 * failure or ``HEDGE_AFTER_MS`` without an answer, and keep the first genuine answer. False when
 * every relay failed. */
function fromRelays(round: number, first: number, store: BeaconStore, fetcher: typeof fetch): Promise<boolean> {
  return new Promise((resolve) => {
    const requests: AbortController[] = []
    let failed = 0
    let settled = false
    let hedge: ReturnType<typeof setTimeout> | undefined
    const settle = (held: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(hedge)
      for (const request of requests) request.abort()
      resolve(held)
    }
    const askNext = () => {
      clearTimeout(hedge)
      if (settled || requests.length === RELAYS.length) return
      const relay = RELAYS[(first + requests.length) % RELAYS.length]!
      const request = new AbortController()
      requests.push(request)
      if (requests.length < RELAYS.length) hedge = setTimeout(askNext, HEDGE_AFTER_MS)
      void ask(relay, request).then((held) => {
        if (held) return settle(true)
        failed += 1
        if (failed === RELAYS.length) settle(false)
        else if (!settled) askNext()
      })
    }
    /** One request: true for an answer the core keeps, false for any failure. */
    const ask = async (relay: string, request: AbortController) => {
      const deadline = setTimeout(() => request.abort(), RELAY_TIMEOUT_MS)
      try {
        const response = await fetcher(beaconUrl(relay, round), { signal: request.signal })
        if (!response.ok) return false
        const answer = new Uint8Array(await response.arrayBuffer())
        return !settled && store.accept(BigInt(round), answer)
      } catch {
        return false
      } finally {
        clearTimeout(deadline)
      }
    }
    askNext()
  })
}
