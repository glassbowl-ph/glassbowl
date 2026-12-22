/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Engine } from '../engine'
import { Beacons, initSync, prepare } from '../wasm/glassbowl_wasm'

/** The verifier for tests: the same WebAssembly the page loads, read from disk (``just wasm``). */
initSync({ module: readFileSync(join(import.meta.dirname, '../wasm/glassbowl_wasm_bg.wasm')) })

export const testEngine: Engine = { prepare, Beacons }
