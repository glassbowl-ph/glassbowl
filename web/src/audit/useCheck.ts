import { useCallback, useEffect, useRef, useState } from 'react'

import { publicBundle, type PublicResult } from '../public/publicApi'
import type { Engine } from './engine'
import type { Progress, Verdict } from './verify'

export type CheckState =
  | { phase: 'idle' }
  | { phase: 'running'; progress: Progress | null }
  | { phase: 'done'; verdict: Verdict; at: Date }
  | { phase: 'failed' }
  | { phase: 'unsupported' }

/** Whether this browser can run the check: the verifier is WebAssembly (Safari 16+, which also has
 * the CSP's ``'wasm-unsafe-eval'``, and every current browser). */
export function browserCanCheck(): boolean {
  return typeof WebAssembly === 'object'
}

/** The one-click check: fetches the latest bundle and verifies it on this device. Each run is
 * started by the viewer (a whole bundle can be megabytes), and drand's beacons are kept for the
 * page's lifetime, so checking again after the next batch fetches only its new round. */
export function useCheck(eventId: string, published: () => (PublicResult | undefined)[]) {
  const [state, setState] = useState<CheckState>({ phase: 'idle' })
  const beacons = useRef<InstanceType<Engine['Beacons']> | null>(null)
  const run = useRef(0)

  useEffect(
    () => () => {
      run.current += 1 // a run still going when the page goes away is dropped
    },
    [],
  )

  const start = useCallback(async () => {
    const mine = ++run.current
    const current = () => run.current === mine
    if (!browserCanCheck()) {
      setState({ phase: 'unsupported' })
      return
    }
    setState({ phase: 'running', progress: null })
    try {
      // The verifier (WebAssembly, BLS12-381 included) loads only when someone checks, not with
      // every page.
      const [{ loadEngine, EngineUnsupported }, { verifyBundle }, { blob }] = await Promise.all([
        import('./engine'),
        import('./verify'),
        publicBundle(eventId),
      ])
      let engine: Engine
      try {
        engine = await loadEngine()
      } catch (error) {
        if (current()) setState(error instanceof EngineUnsupported ? { phase: 'unsupported' } : { phase: 'failed' })
        return
      }
      beacons.current ??= new engine.Beacons()
      const verdict = await verifyBundle(engine, eventId, new Uint8Array(await blob.arrayBuffer()), {
        published: published(),
        beacons: beacons.current,
        onProgress: (progress: Progress) => {
          if (current()) setState({ phase: 'running', progress })
        },
      })
      if (current()) setState({ phase: 'done', verdict, at: new Date() })
    } catch {
      if (current()) setState({ phase: 'failed' })
    }
  }, [eventId, published])

  return { state, start }
}
