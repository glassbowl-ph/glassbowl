/**
 * Drives one bowl: its pile, its loop and its winners' lifts, for the `<Bowl>` component.
 *
 * - The loop runs only while something moves (a shake, a settle, a flight, a shrink); at rest it
 *   costs zero frames. Fixed timestep, at most `MAX_STEPS_PER_FRAME` steps per frame.
 * - Every winner lands on a timer (`i × stagger + lift`), never on the loop, so `onLanded` fires in
 *   a hidden tab, off screen, with reduced motion and without a canvas. Off screen or hidden, or
 *   in the `done` phase, pending winners land at once. With reduced motion they land at once and
 *   their targets fade in (CSS).
 * - Winners are lifted by entry ID: a position whose ID the bowl hasn't lifted yet (a new winner,
 *   or a redraw's replacement) gets a lift into its target. The pile is refilled only for a new
 *   pool (`drawKey`, `size`, `seed`), or for a new ball count between draws, so it never refills
 *   during a countdown, a reveal or a redraw.
 */
import {
  ballCount,
  bowlScale,
  type BowlPhase,
  type BowlSize,
  type BowlState,
  createBowl,
  easeLift,
  FISHBOWL,
  fitView,
  flightPoint,
  isAtRest,
  isStill,
  type Lift,
  liftProgress,
  liftWinners,
  mouthFor,
  removeLanded,
  SETTLE_MAX,
  startShake,
  step,
  STEP_SECONDS,
  stopShake,
  toView,
  type Vec,
  type View,
} from './engine'
import { FlightLayer } from './flightLayer'
import { type BowlPalette, BowlPainter, cappedDpr, type Flight, paletteKey, readPalette } from './render'
import { type BowlTimings, liftStagger, readTimings } from './timings'

/** What the bowl should show, from its props. */
type BowlInput = {
  entries: number
  size: BowlSize
  seed: number
  drawKey: string
  phase: BowlPhase
  /** Entry IDs as they stand, in committed order. */
  winners: readonly string[]
  reducedMotion: boolean
}

export type BowlCallbacks = {
  targetOf: (index: number) => Element | null
  onLanded: (index: number, id: string) => void
}

type PendingLift = {
  /** Lifts land in the order they were lifted: `seq` counts them in this draw. */
  seq: number
  index: number
  id: string
  lift: Lift | null
  /** Engine time and wall time (ms) when it was lifted, to place it on its flight. */
  liftedAt: number
  wallAt: number
  startsAt: number
  timer: ReturnType<typeof setTimeout>
}

type Layout = { width: number; height: number; offsetX: number; offsetY: number }
type Target = Vec & { radius: number }
/** Where the canvas and the winners' targets are on the page, measured once and reused until
 * something may have moved them (a resize, a scroll, a landing). */
type PageRects = { canvas: DOMRect; ratio: number; targets: Map<number, DOMRect | null> }

const MAX_STEPS_PER_FRAME = 4
const MAX_FRAME_SECONDS = 0.1
const SHRINK_SECONDS = 0.15
const SHRINK_DONE = 0.002
const BURST_MS = 450
const BURST_GROWTH = 2.2
const SETTLE_MAX_MS = SETTLE_MAX * 1000
/** Without a target, a winner rises to here (world units above the opening) and grows. */
const NO_TARGET_RISE = 160
const NO_TARGET_GROWTH = 1.6

function sameInput(a: BowlInput, b: BowlInput): boolean {
  return (
    a.entries === b.entries &&
    a.size === b.size &&
    a.seed === b.seed &&
    a.drawKey === b.drawKey &&
    a.phase === b.phase &&
    a.reducedMotion === b.reducedMotion &&
    a.winners.length === b.winners.length &&
    a.winners.every((id, i) => id === b.winners[i])
  )
}

function hashText(text: string): number {
  let hash = 0
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0
  return hash
}

export class BowlAnimator {
  private readonly host: HTMLElement
  private readonly canvas: HTMLCanvasElement
  private readonly callbacks: () => BowlCallbacks
  private readonly painter: BowlPainter | null
  private readonly flightLayer = new FlightLayer()
  private readonly timings: BowlTimings
  private palette: BowlPalette | null = null
  private paletteKey = ''
  private layout: Layout = { width: 0, height: 0, offsetX: 0, offsetY: 0 }
  private rects: PageRects | null = null
  private watchingLayout = false

  private input: BowlInput | null = null
  private state: BowlState | null = null
  /** The entry IDs lifted in this draw, and how many lifts that took. */
  private lifted = new Set<string>()
  private lifts = 0
  private pending: PendingLift[] = []
  private awaitingRest = false
  private settleTimer: ReturnType<typeof setTimeout> | null = null
  private settleUntil = 0
  private scale = 1
  private scaleTarget = 1

  private onScreen = true
  private pageVisible = true
  private frame: number | null = null
  private lastFrame = 0
  private accumulator = 0
  private disposed = false

  constructor(host: HTMLElement, canvas: HTMLCanvasElement, callbacks: () => BowlCallbacks) {
    this.host = host
    this.canvas = canvas
    this.callbacks = callbacks
    this.painter = BowlPainter.for(canvas)
    this.timings = readTimings(host)
    this.measure()
  }

  // ---- Commands from the component

  /** Brings the bowl in line with its props: a new pool, a new phase, new winners. */
  sync(next: BowlInput): void {
    const previous = this.input
    if (previous && sameInput(previous, next)) return
    this.input = next
    const changed = (key: keyof BowlInput) => !previous || previous[key] !== next[key]
    if (changed('drawKey')) this.forgetLifts()
    // Between draws, a count that arrives late refills; once a batch is locked in, its pool is
    // fixed, so a count changing then (the round's dropping as winners leave) never does.
    const recounted =
      previous?.phase === 'idle' &&
      next.phase === 'idle' &&
      ballCount(previous.entries, previous.size) !== ballCount(next.entries, next.size)
    const newPool = changed('drawKey') || changed('size') || changed('seed') || recounted
    if (newPool) this.refill(next)
    if (newPool || changed('phase') || changed('reducedMotion')) this.applyPhase()
    this.liftPending()
    this.aimScale(bowlScale(next.size, next.phase, next.winners.length), !previous)
    this.refresh()
  }

  setOnScreen(onScreen: boolean): void {
    this.setActivity(onScreen, this.pageVisible)
  }

  setPageVisible(pageVisible: boolean): void {
    this.setActivity(this.onScreen, pageVisible)
  }

  /** The bowl's box changed size: a new backing store, then a repaint. */
  resize(): void {
    this.measure()
    this.forgetRects()
    this.refresh()
  }

  /** Reads the colours (nothing is painted until the first call, on mount) and repaints if they
   * changed: call again whenever the theme may have. */
  restyle(): void {
    if (!this.painter) return
    const palette = readPalette(this.host)
    const key = paletteKey(palette)
    if (key === this.paletteKey) return
    this.palette = palette
    this.paletteKey = key
    this.refresh()
  }

  /** Stops everything without landing anyone: the component is gone. */
  dispose(): void {
    this.disposed = true
    this.stopLoop()
    this.forgetLifts()
  }

  // ---- The pile and its phase

  private refill(input: BowlInput): void {
    this.landAllNow()
    this.state = createBowl(input.entries, { size: input.size, seed: input.seed })
    this.accumulator = 0
  }

  private get active(): boolean {
    return this.onScreen && this.pageVisible
  }

  /** Whether the pile can be seen moving: a canvas, on screen, motion allowed. */
  private get canMove(): boolean {
    return this.painter !== null && this.active && !this.input?.reducedMotion
  }

  private applyPhase(): void {
    const { state, input } = this
    if (!state || !input) return
    if (input.phase === 'waiting' && this.canMove) {
      if (state.motion !== 'shake') startShake(state)
    } else {
      stopShake(state)
    }
  }

  private setActivity(onScreen: boolean, pageVisible: boolean): void {
    const wasActive = this.active
    this.onScreen = onScreen
    this.pageVisible = pageVisible
    if (wasActive === this.active) return
    if (!this.active) {
      this.landAllNow()
      this.stopLoop()
    }
    this.applyPhase()
    this.liftPending()
    this.refresh()
  }

  // ---- Lifting and landing

  /** The positions whose winner hasn't been lifted yet, in order. */
  private unlifted(input: BowlInput): number[] {
    const seen = new Set<string>()
    const indices: number[] = []
    input.winners.forEach((id, index) => {
      if (!this.lifted.has(id) && !seen.has(id)) indices.push(index)
      seen.add(id)
    })
    return indices
  }

  /** Lifts the winners not lifted yet, once the pile is at rest (or at the latest after the settle cap). */
  private liftPending(force = false): void {
    const { state, input } = this
    if (!state || !input) return
    if (input.phase === 'done') this.landAllNow()
    const indices = input.phase === 'revealing' || input.phase === 'done' ? this.unlifted(input) : []
    if (indices.length === 0) {
      // Nothing left to lift (a void, say, ended the reveal while the pile settled): stop waiting
      // for rest, or the loop would keep asking for frames.
      this.stopAwaitingRest()
      return
    }
    const instant = input.phase === 'done' || !this.active || input.reducedMotion
    if (!instant && !force && this.canMove && !isAtRest(state)) {
      this.awaitRest()
      return
    }
    this.beginLifts(state, input, indices, instant)
  }

  private awaitRest(): void {
    if (this.awaitingRest) return
    this.awaitingRest = true
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null
      this.liftPending(true)
    }, SETTLE_MAX_MS)
  }

  private stopAwaitingRest(): void {
    this.awaitingRest = false
    if (this.settleTimer !== null) clearTimeout(this.settleTimer)
    this.settleTimer = null
  }

  private beginLifts(state: BowlState, input: BowlInput, indices: readonly number[], instant: boolean): void {
    this.stopAwaitingRest()
    const count = indices.length
    const seed = (input.seed * 7919 + hashText(input.drawKey) + this.lifts * 104729) | 0
    const ids = indices.map((index) => input.winners[index])
    for (const id of ids) this.lifted.add(id)
    if (instant) {
      this.lifts += count
      liftWinners(state, { count, stagger: 0, duration: 0, seed })
      removeLanded(state, Infinity)
      indices.forEach((index, k) => this.land(index, ids[k]))
      this.keepSettling()
      return
    }
    const liftedAt = state.time
    const wallAt = performance.now()
    const { lift } = this.timings
    const stagger = liftStagger(count, this.timings.stagger)
    const fresh = liftWinners(state, { count, stagger: stagger / 1000, duration: lift / 1000, seed })
    indices.forEach((index, k) => {
      const seq = this.lifts++
      this.pending.push({
        seq,
        index,
        id: ids[k],
        lift: fresh[k] ?? null,
        liftedAt,
        wallAt,
        startsAt: wallAt + k * stagger,
        timer: setTimeout(() => this.landThrough(seq), k * stagger + lift),
      })
    })
    if (this.painter) this.flightLayer.show()
    this.forgetRects()
    this.watchLayout(true)
  }

  /** Lands every pending lift up to lift `seq`, in the order they were lifted. */
  private landThrough(seq: number): void {
    while (this.pending.length > 0 && this.pending[0].seq <= seq) {
      const landing = this.pending.shift() as PendingLift
      clearTimeout(landing.timer)
      if (landing.lift && this.state) removeLanded(this.state, landing.lift.startsAt + landing.lift.duration)
      this.land(landing.index, landing.id)
    }
    this.forgetRects()
    if (this.pending.length === 0) {
      this.flightLayer.hide()
      this.watchLayout(false)
      this.keepSettling()
    }
    this.refresh()
  }

  private landAllNow(): void {
    const last = this.pending.at(-1)
    if (last) this.landThrough(last.seq)
  }

  private land(index: number, id: string): void {
    if (!this.disposed) this.callbacks().onLanded(index, id)
  }

  /** A new draw: pending lifts are dropped without landing. */
  private forgetLifts(): void {
    for (const pending of this.pending) clearTimeout(pending.timer)
    this.pending = []
    this.lifted = new Set()
    this.lifts = 0
    this.stopAwaitingRest()
    this.flightLayer.hide()
    this.watchLayout(false)
  }

  /** The pile closes the gaps winners left: keep stepping until it's still, for at most the settle cap. */
  private keepSettling(): void {
    if (this.canMove) this.settleUntil = performance.now() + SETTLE_MAX_MS
  }

  // ---- Size and placement

  private aimScale(target: number, immediately: boolean): void {
    this.scaleTarget = target
    if (immediately || !this.canMove) this.scale = target
  }

  private shrink(seconds: number): void {
    const gap = this.scaleTarget - this.scale
    this.scale = Math.abs(gap) < SHRINK_DONE ? this.scaleTarget : this.scale + gap * (1 - Math.exp(-seconds / SHRINK_SECONDS))
  }

  /** The host's layout box and how far the canvas bleeds past it (bowl.css), in CSS px. */
  private measure(): void {
    this.layout = {
      width: this.host.clientWidth,
      height: this.host.clientHeight,
      offsetX: -this.canvas.offsetLeft,
      offsetY: -this.canvas.offsetTop,
    }
    const width = this.canvas.offsetWidth
    const height = this.canvas.offsetHeight
    this.painter?.resize({ width, height, dpr: cappedDpr(window.devicePixelRatio, width, height) })
  }

  private view(): View {
    const fitted = fitView(this.layout, this.scale)
    return { ...fitted, offsetX: fitted.offsetX + this.layout.offsetX, offsetY: fitted.offsetY + this.layout.offsetY }
  }

  // ---- The loop

  private needsFrames(now: number): boolean {
    const { state } = this
    if (!state || !this.painter || !this.active) return false
    return (
      state.motion !== 'rest' ||
      this.pending.length > 0 ||
      this.awaitingRest ||
      this.scale !== this.scaleTarget ||
      (now < this.settleUntil && !isStill(state))
    )
  }

  /** Paints once at rest, or keeps the loop going while something moves. */
  private refresh(): void {
    if (this.disposed || !this.active) return
    const now = performance.now()
    if (this.needsFrames(now)) this.startLoop()
    else if (this.frame === null) this.paint(now)
  }

  private startLoop(): void {
    if (this.frame !== null) return
    this.lastFrame = 0
    this.frame = requestAnimationFrame(this.tick)
  }

  private stopLoop(): void {
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = null
  }

  private readonly tick = (now: number): void => {
    this.frame = null
    const { state } = this
    if (this.disposed || !state) return
    const seconds = this.lastFrame ? Math.min(MAX_FRAME_SECONDS, (now - this.lastFrame) / 1000) : 0
    this.lastFrame = now
    this.advance(state, seconds)
    this.shrink(seconds)
    if (this.awaitingRest && isAtRest(state)) this.liftPending(true)
    this.paint(now)
    if (this.needsFrames(now)) this.frame = requestAnimationFrame(this.tick)
  }

  private advance(state: BowlState, seconds: number): void {
    this.accumulator += seconds
    let steps = 0
    while (this.accumulator >= STEP_SECONDS && steps < MAX_STEPS_PER_FRAME) {
      step(state)
      this.accumulator -= STEP_SECONDS
      steps++
    }
    if (steps === MAX_STEPS_PER_FRAME) this.accumulator = Math.min(this.accumulator, STEP_SECONDS)
  }

  private paint(now: number): void {
    const { state, painter, palette } = this
    if (!state || !painter || !palette) return
    const view = this.view()
    painter.paint(state, view, palette)
    if (this.pending.length > 0) this.flightLayer.paint(this.flights(state, view, now), palette)
  }

  // ---- Flights, in viewport px

  /** While winners fly, a scroll or a window resize may move their targets: measure again. */
  private watchLayout(watch: boolean): void {
    if (watch === this.watchingLayout) return
    this.watchingLayout = watch
    const listen = watch ? window.addEventListener.bind(window) : window.removeEventListener.bind(window)
    listen('scroll', this.forgetRects, { capture: true, passive: true })
    listen('resize', this.forgetRects)
  }

  private readonly forgetRects = (): void => {
    this.rects = null
  }

  private pageRects(): PageRects {
    if (!this.rects) {
      const canvas = this.canvas.getBoundingClientRect()
      const ratio = this.canvas.offsetWidth > 0 ? canvas.width / this.canvas.offsetWidth : 1
      this.rects = { canvas, ratio, targets: new Map() }
    }
    return this.rects
  }

  private targetRect(rects: PageRects, index: number): DOMRect | null {
    if (!rects.targets.has(index)) rects.targets.set(index, this.callbacks().targetOf(index)?.getBoundingClientRect() ?? null)
    return rects.targets.get(index) ?? null
  }

  private flights(state: BowlState, view: View, now: number): Flight[] {
    const rects = this.pageRects()
    const { canvas, ratio } = rects
    const toPage = (p: Vec): Vec => {
      const local = toView(view, p)
      return { x: canvas.left + local.x * ratio, y: canvas.top + local.y * ratio }
    }
    const ballRadius = state.radius * view.scale * ratio
    const flights: Flight[] = []
    for (const pending of this.pending) {
      if (!pending.lift || now < pending.startsAt) continue
      const progress = liftProgress(pending.lift, pending.liftedAt + (now - pending.wallAt) / 1000)
      const from = toPage(pending.lift.from)
      const target = this.targetOf(this.targetRect(rects, pending.index), toPage, ballRadius)
      const at = flightPoint(from, toPage(mouthFor(pending.lift.from)), target, progress)
      const burstAge = (now - pending.startsAt) / BURST_MS
      flights.push({
        x: at.x,
        y: at.y,
        radius: ballRadius + (target.radius - ballRadius) * progress,
        burst:
          burstAge < 1
            ? { x: from.x, y: from.y, radius: ballRadius * (1 + BURST_GROWTH * easeLift(burstAge)), progress: burstAge }
            : null,
      })
    }
    return flights
  }

  /** Where a winner lands: the centre of its target's box, or above the bowl when it has none. */
  private targetOf(box: DOMRect | null, toPage: (p: Vec) => Vec, ballRadius: number): Target {
    if (box && box.width > 0) return { x: box.left + box.width / 2, y: box.top + box.height / 2, radius: box.width / 2 }
    const above = toPage({ x: FISHBOWL.mouth.x, y: FISHBOWL.rim - NO_TARGET_RISE })
    return { ...above, radius: ballRadius * NO_TARGET_GROWTH }
  }
}
