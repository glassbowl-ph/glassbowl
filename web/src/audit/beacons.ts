/** Fetching drand's beacons for the Verify button, the host's half of the check: the Rust core
 * names the rounds and judges each relay's answer, the page fetches them. Same rules as the
 * native glassbowl-verify (``crates/glassbowl-verify/src/beacons.rs``): four rounds at a time,
 * each from the first relay that serves a genuine copy, and no more rounds once a round has
 * failed on every relay (drand is out of reach, a blocked network say). */

/** quicknet's chain, as ``glassbowl_draw.drand.CHAIN_HASH``. */
export const CHAIN_HASH = '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971'
/** drand's relays, the same in every verifier; ``web/public/_headers`` allows exactly these. */
export const RELAYS = ['api.drand.sh', 'api2.drand.sh', 'api3.drand.sh', 'drand.cloudflare.com'] as const

export const BEACONS_AT_ONCE = 4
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
  for (let i = 0; i < wanted.length; i += BEACONS_AT_ONCE) {
    const answered = await Promise.all(wanted.slice(i, i + BEACONS_AT_ONCE).map((round) => fromRelays(round, store, fetcher)))
    if (!answered.every(Boolean)) return
  }
}

/** Ask every relay for ``round`` at once and keep the first genuine answer. */
async function fromRelays(round: number, store: BeaconStore, fetcher: typeof fetch): Promise<boolean> {
  const ask = async (relay: string) => {
    const response = await fetcher(beaconUrl(relay, round), { signal: AbortSignal.timeout(RELAY_TIMEOUT_MS) })
    if (!response.ok) throw new Error(`relay answered ${response.status}`)
    const answer = new Uint8Array(await response.arrayBuffer())
    if (!store.accept(BigInt(round), answer)) throw new Error('not a genuine beacon')
  }
  try {
    await Promise.any(RELAYS.map(ask))
    return true
  } catch {
    return false
  }
}
