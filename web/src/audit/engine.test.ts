// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, test, vi } from 'vitest'

import { EngineUnsupported, loadEngine } from './engine'

const wasm = () => readFileSync(join(import.meta.dirname, 'wasm/glassbowl_wasm_bg.wasm'))
const serving = (body: BodyInit | null, status = 200) => (async () => new Response(body, { status })) as typeof fetch

afterEach(() => vi.unstubAllGlobals())

test('a browser without WebAssembly is unsupported', async () => {
  vi.stubGlobal('WebAssembly', undefined)
  await expect(loadEngine(serving(wasm()))).rejects.toBeInstanceOf(EngineUnsupported)
})

test('a module this browser can’t compile is unsupported too', async () => {
  const broken = new Uint8Array([0, 0x61, 0x73, 0x6d, 99, 0, 0, 0])
  await expect(loadEngine(serving(broken))).rejects.toBeInstanceOf(EngineUnsupported)
})

test('the app’s HTML in place of the module (an old page after a deploy) is a plain failure', async () => {
  const failure = loadEngine(serving('<!doctype html><html></html>'))
  await expect(failure).rejects.toThrow('not WebAssembly')
  await expect(failure).rejects.not.toBeInstanceOf(EngineUnsupported)
})

test('a failed download is a plain failure, to retry', async () => {
  const failure = loadEngine(serving(null, 503))
  await expect(failure).rejects.toThrow('the verifier didn’t load (503)')
  await expect(failure).rejects.not.toBeInstanceOf(EngineUnsupported)
})

test('once loaded, the engine is loaded once', async () => {
  const fetcher = vi.fn(serving(wasm()))
  const engine = await loadEngine(fetcher)
  expect(await loadEngine(fetcher)).toBe(engine)
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(new engine.Beacons().has(1n)).toBe(false)
})
