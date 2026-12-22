import init, { Beacons, prepare } from './wasm/glassbowl_wasm'
import wasmUrl from './wasm/glassbowl_wasm_bg.wasm?url'

/** The Rust core's verifier, as WebAssembly (``crates/glassbowl-wasm``, built by ``just wasm``).
 * It loads only when someone presses Verify, once per page: a hashed asset under ``/assets/``,
 * so the browser caches it for good. */

export type Engine = { prepare: typeof prepare; Beacons: typeof Beacons }

/** This browser can't run the verifier: no WebAssembly, or a policy that blocks it. Not a network
 * failure, which is thrown as it is so Try again can retry it. */
export class EngineUnsupported extends Error {}

let loading: Promise<Engine> | null = null

export function loadEngine(fetcher: typeof fetch = fetch.bind(globalThis)): Promise<Engine> {
  loading ??= load(fetcher).catch((error: unknown) => {
    loading = null // a failed load is tried again next time
    throw error
  })
  return loading
}

async function load(fetcher: typeof fetch): Promise<Engine> {
  if (typeof WebAssembly !== 'object') throw new EngineUnsupported('this browser has no WebAssembly')
  // Fetched here, not by the glue, so a network failure is told apart from a browser that can't run it.
  const response = await fetcher(wasmUrl)
  if (!response.ok) throw new Error(`the verifier didn’t load (${response.status})`)
  const bytes = await response.arrayBuffer()
  try {
    await init({ module_or_path: bytes })
  } catch (error) {
    throw new EngineUnsupported(error instanceof Error ? error.message : String(error))
  }
  return { prepare, Beacons }
}
