/**
 * The fishbowl's physics: a pile of balls in a glass bowl, shaken while the draw waits for its
 * random number, then settled, with winners lifted out through the opening. Pure and seeded: no DOM,
 * no clock, no system randomness, so the same seed always gives the same pile. Ported from the
 * prototype (plans/prototypes/bowl-kit.js). Commands mutate the state in place; queries don't.
 *
 * World units are the presenter's 1920 × 1080 space; time is engine seconds, one step at a time.
 */

export const MAX_BALLS = 160

export type Vec = { x: number; y: number }
export type BowlSize = 'stage' | 'panel' | 'mark'
export type BowlPhase = 'idle' | 'waiting' | 'settling' | 'revealing' | 'done'
type BowlMotion = 'rest' | 'shake' | 'settle'

/** A ball on its way out: the `order`th winner, leaving from `from` at `startsAt` (engine seconds). */
export type Lift = { order: number; startsAt: number; duration: number; from: Vec }
export type Ball = { x: number; y: number; px: number; py: number; depth: number; lift: Lift | null }

/** How far the shaken bowl is displaced and turned (about `FISHBOWL.pivot`), for drawing. */
type Tilt = { x: number; y: number; angle: number }

export type BowlState = {
  balls: Ball[]
  radius: number
  motion: BowlMotion
  time: number
  shakeTime: number
  shakeEndsAt: number
  settleSince: number
  tilt: Tilt
  random: () => number
}

type LiftPlan = { count: number; stagger: number; duration: number; seed: number }

/** World → CSS px: `css = world × scale + offset`. */
export type View = { scale: number; offsetX: number; offsetY: number }

type Box = { x0: number; y0: number; x1: number; y1: number }

type BowlShape = {
  /** The glass, from the left of the opening down round the foot and up to its right. */
  outline: readonly Vec[]
  /** The normal at each outline point, pointing into the bowl. */
  normals: readonly Vec[]
  rim: number
  opening: { centre: Vec; radiusX: number; radiusY: number }
  mouth: Vec
  foot: { y: number; width: number; radiusY: number }
  pivot: Vec
  glassRadius: number
  bottom: number
  left: number
  right: number
  floor: number
  box: Box
}

const CENTRE_X = 960
const GLASS_RADIUS = 310
const GLASS_CENTRE_Y = 700
const OPENING_HALF_WIDTH = 176
const OPENING_DROP = 180
const OPENING_ASPECT = 0.16
const FOOT_DROP = 272
const FOOT_FLARE = 1.35
const FOOT_ROUNDING = 1.15
const FOOT_BLEND = 16
const NECK_DEPTH = 48
const NECK_SAMPLES = 16
const BODY_SAMPLES = 90
const FLOOR_GAP = 14
const BOX_MARGIN = 30
const BOX_FOOT_MARGIN = 22
const MOUTH_RISE = 30
const MOUTH_SPREAD = 0.4
/** How far in from the outline the glass is drawn (render.ts: its wall and inner line). Balls keep
 * this far off the outline, so none is drawn over the glass. */
export const GLASS_THICKNESS = 12

const GRAVITY = 2600
export const STEP_SECONDS = 1 / 120
const RELAXATION_PASSES = 3
const SHAKE = { x1: 22, x2: 9, y1: 16, y2: 6, tilt: 0.09 }
const SHAKE_RAMP_UP = 0.4
const SHAKE_FADE = 0.7
const SHAKE_JITTER = 600
const SHAKE_PHASE_SEED = 99
const DAMPING: Record<BowlMotion, number> = { shake: 0.995, settle: 0.94, rest: 0.985 }
const GLASS_FRICTION_SHAKING = 0.97
const GLASS_FRICTION = 0.85
const MAX_SPEED_PER_RADIUS = 0.9
/** Below this speed (world units a second) the pile reads as still. */
const STILLNESS = 25
const SETTLE_MIN = 0.5
/** The longest a pile takes to settle after a shake, in seconds; the animator waits no longer. */
export const SETTLE_MAX = 2.2
const FILL = 0.34
const RADIUS_MIN = 9
const RADIUS_MAX = 26
const PRE_SETTLE_STEPS = 400
const SETTLED_PILES_KEPT = 32
const SPAWN_WIDTH = 0.6
const SPAWN_MARGIN = 30
const NEAR_ZERO = 1e-6

const CAPS: Record<BowlSize, number> = { stage: MAX_BALLS, panel: 120, mark: 40 }

const STAGE_REVEAL_SCALE = 0.75
const STAGE_GRID_SCALE = 0.57
const FEW_WINNERS = 3

const MULBERRY_INCREMENT = 0x6d2b79f5

/** mulberry32: a small seeded generator, uniform on [0, 1), starting `skip` draws in. */
function seededRandom(seed: number, skip = 0): () => number {
  let a = (seed + Math.imul(skip, MULBERRY_INCREMENT)) | 0
  return () => {
    a = (a + MULBERRY_INCREMENT) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---- The shape

function cubicCurve(p0: Vec, p1: Vec, p2: Vec, p3: Vec, samples: number): Vec[] {
  return Array.from({ length: samples + 1 }, (_, i) => {
    const t = i / samples
    const m = 1 - t
    const at = (a: number, b: number, c: number, d: number) =>
      m * m * m * a + 3 * m * m * t * b + 3 * m * t * t * c + t * t * t * d
    return { x: at(p0.x, p1.x, p2.x, p3.x), y: at(p0.y, p1.y, p2.y, p3.y) }
  })
}

function circleArc(centre: Vec, radius: number, from: number, to: number, samples: number): Vec[] {
  return Array.from({ length: samples + 1 }, (_, i) => {
    const angle = from + ((to - from) * i) / samples
    return { x: centre.x + radius * Math.cos(angle), y: centre.y + radius * Math.sin(angle) }
  })
}

/** A minimum with a rounded corner, so the body blends into the foot. */
function smoothMin(p: number, q: number): number {
  const m = Math.min(p, q)
  return m - FOOT_BLEND * Math.log(Math.exp((m - p) / FOOT_BLEND) + Math.exp((m - q) / FOOT_BLEND))
}

function outlineNormals(outline: readonly Vec[]): Vec[] {
  return outline.map((_, i) => {
    const at = Math.min(i, outline.length - 2)
    const a = outline[at]
    const b = outline[at + 1]
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1
    return { x: (b.y - a.y) / length, y: -(b.x - a.x) / length }
  })
}

function buildFishbowl(): BowlShape {
  const R = GLASS_RADIUS
  const pivot = { x: CENTRE_X, y: GLASS_CENTRE_Y }
  const rim = pivot.y - Math.sqrt(R * R - OPENING_DROP * OPENING_DROP)
  const footY = pivot.y + FOOT_DROP
  const footWidth = Math.sqrt(R * R - FOOT_DROP * FOOT_DROP)
  const footRadiusY = footWidth * OPENING_ASPECT
  const flaredWidth = footWidth * FOOT_FLARE
  const flaredRadiusY = footRadiusY * FOOT_ROUNDING
  const footFront = (x: number) => {
    const u = (x - CENTRE_X) / flaredWidth
    return Math.abs(u) < 1 ? footY + flaredRadiusY * Math.sqrt(1 - u * u) : footY + 400
  }

  const shoulderY = rim + NECK_DEPTH
  const shoulderX = -Math.sqrt(R * R - (shoulderY - pivot.y) ** 2)
  const shoulderAngle = Math.atan2(shoulderY - pivot.y, shoulderX) + 2 * Math.PI
  const tangent = { x: -Math.sin(shoulderAngle), y: Math.cos(shoulderAngle) }
  const neck = cubicCurve(
    { x: CENTRE_X - OPENING_HALF_WIDTH, y: rim },
    { x: CENTRE_X - OPENING_HALF_WIDTH, y: rim + 16 },
    { x: CENTRE_X + shoulderX + tangent.x * 40, y: shoulderY + tangent.y * 40 },
    { x: CENTRE_X + shoulderX, y: shoulderY },
    NECK_SAMPLES,
  )
  const body = circleArc(pivot, R, shoulderAngle, Math.PI / 2, BODY_SAMPLES)
    .slice(1)
    .map((p) => ({ x: p.x, y: smoothMin(p.y, footFront(p.x)) }))
  const left = [...neck, ...body]
  const right = left
    .slice(0, -1)
    .reverse()
    .map((p) => ({ x: 2 * CENTRE_X - p.x, y: p.y }))
  const outline = [...left, ...right]

  const xs = outline.map((p) => p.x)
  const leftEdge = Math.min(...xs)
  const rightEdge = Math.max(...xs)
  const floor = footY + footRadiusY + FLOOR_GAP
  return {
    outline,
    normals: outlineNormals(outline),
    rim,
    opening: {
      centre: { x: CENTRE_X, y: rim },
      radiusX: OPENING_HALF_WIDTH,
      radiusY: OPENING_HALF_WIDTH * OPENING_ASPECT,
    },
    mouth: { x: CENTRE_X, y: rim - MOUTH_RISE },
    foot: { y: footY, width: footWidth, radiusY: footRadiusY },
    pivot,
    glassRadius: R,
    bottom: Math.max(...outline.map((p) => p.y)),
    left: leftEdge,
    right: rightEdge,
    floor,
    box: { x0: leftEdge - BOX_MARGIN, y0: rim - BOX_MARGIN, x1: rightEdge + BOX_MARGIN, y1: floor + BOX_FOOT_MARGIN },
  }
}

export const FISHBOWL: BowlShape = buildFishbowl()

type Segment = { ax: number; ay: number; dx: number; dy: number; length: number; nx: number; ny: number; box: Box }

function segmentsAlong(points: readonly Vec[]): Segment[] {
  return points.slice(0, -1).flatMap((a, i) => {
    const b = points[i + 1]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length < NEAR_ZERO) return []
    const dx = (b.x - a.x) / length
    const dy = (b.y - a.y) / length
    const box = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) }
    return [{ ax: a.x, ay: a.y, dx, dy, length, nx: dy, ny: -dx, box }]
  })
}

/** The left side of the glass, top to bottom. It only ever goes down, so a height has one width. */
const LEFT_SIDE: readonly Vec[] = FISHBOWL.outline.slice(0, Math.ceil(FISHBOWL.outline.length / 2))

/**
 * One side of the glass's segments, top to bottom, so the ones level with a ball are a binary
 * search away. Both sides only ever go down, so each segment's top and bottom do too.
 * `reversed`: the outline runs bottom to top on this side, so outline order is back to front.
 */
type Side = { segments: readonly Segment[]; reversed: boolean; x0: number; x1: number }

function sideOf(segments: Segment[], reversed: boolean): Side {
  return {
    segments: reversed ? [...segments].reverse() : segments,
    reversed,
    x0: Math.min(...segments.map((s) => s.box.x0)),
    x1: Math.max(...segments.map((s) => s.box.x1)),
  }
}

const LEFT_SEGMENTS = segmentsAlong(LEFT_SIDE)
const RIGHT_SEGMENTS = segmentsAlong(FISHBOWL.outline.slice(LEFT_SIDE.length - 1))
/** Every segment of the glass, in outline order. */
const SEGMENTS: readonly Segment[] = [...LEFT_SEGMENTS, ...RIGHT_SEGMENTS]
const LEFT_WALL = sideOf(LEFT_SEGMENTS, false)
const RIGHT_WALL = sideOf(RIGHT_SEGMENTS, true)

/** The first index in `side` whose segment passes `isPast`, which is false then true down the side. */
function firstPast(side: Side, isPast: (s: Segment) => boolean): number {
  let lo = 0
  let hi = side.segments.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (isPast(side.segments[mid])) hi = mid
    else lo = mid + 1
  }
  return lo
}

function polygonArea(points: readonly Vec[]): number {
  let twice = 0
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]
    twice += p.x * q.y - q.x * p.y
  })
  return Math.abs(twice) / 2
}

/** How far along a segment its closest point to (x, y) lies, clamped to the segment. */
function alongSegment(s: Segment, x: number, y: number): number {
  return Math.max(0, Math.min(s.length, (x - s.ax) * s.dx + (y - s.ay) * s.dy))
}

function distanceToSegment(s: Segment, x: number, y: number): number {
  const along = alongSegment(s, x, y)
  const ox = x - (s.ax + s.dx * along)
  const oy = y - (s.ay + s.dy * along)
  return Math.sqrt(ox * ox + oy * oy)
}

function isNearSegment(s: Segment, x: number, y: number, reach: number): boolean {
  return x > s.box.x0 - reach && x < s.box.x1 + reach && y > s.box.y0 - reach && y < s.box.y1 + reach
}

const GLASS_AREA = polygonArea(FISHBOWL.outline)

/** The largest distance from the pivot that touches no glass: within it, a ball needs no wall check. */
const CLEAR_RADIUS = Math.min(...SEGMENTS.map((s) => distanceToSegment(s, FISHBOWL.pivot.x, FISHBOWL.pivot.y)))

/** The glass's half-width at height `y` (between the rim and the bottom). */
function halfWidthAt(y: number): number {
  let lo = 0
  let hi = LEFT_SIDE.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (LEFT_SIDE[mid].y < y) lo = mid
    else hi = mid
  }
  const a = LEFT_SIDE[lo]
  const b = LEFT_SIDE[hi]
  const t = b.y > a.y ? (y - a.y) / (b.y - a.y) : 1
  return CENTRE_X - (a.x + (b.x - a.x) * t)
}

/** Whether a point is inside the glass. */
export function isInsideGlass(point: Vec): boolean {
  if (point.y < FISHBOWL.rim || point.y > FISHBOWL.bottom) return false
  return Math.abs(point.x - CENTRE_X) < halfWidthAt(point.y)
}

/** Where a ball leaving from `from` passes the opening: just above it, pulled toward the middle. */
export function mouthFor(from: Vec): Vec {
  const reach = FISHBOWL.opening.radiusX / 2
  const offset = Math.max(-reach, Math.min(reach, (from.x - CENTRE_X) * MOUTH_SPREAD))
  return { x: CENTRE_X + offset, y: FISHBOWL.mouth.y }
}

// ---- Creating

function assertEntries(entries: number): void {
  if (!Number.isInteger(entries) || entries < 0) {
    throw new RangeError(`entries must be a whole number ≥ 0, not ${entries}`)
  }
}

/** How many balls the bowl draws for a pool: the real count, up to the size's cap. */
export function ballCount(entries: number, size: BowlSize): number {
  assertEntries(entries)
  return Math.min(entries, CAPS[size])
}

function radiusFor(count: number): number {
  const fitted = Math.sqrt((FILL * GLASS_AREA) / Math.max(count, 1) / Math.PI)
  return Math.max(RADIUS_MIN, Math.min(RADIUS_MAX, fitted))
}

function spawnBall(random: () => number): Ball {
  const x = CENTRE_X + (random() - 0.5) * (FISHBOWL.right - FISHBOWL.left) * SPAWN_WIDTH
  const y = FISHBOWL.rim + SPAWN_MARGIN + random() * (FISHBOWL.bottom - FISHBOWL.rim - 2 * SPAWN_MARGIN)
  return { x, y, px: x, py: y, depth: random(), lift: null }
}

/** Draws each spawned ball takes from the generator (x, y, depth). */
const DRAWS_PER_BALL = 3

const REST_TILT: Tilt = Object.freeze({ x: 0, y: 0, angle: 0 })

function restingState(balls: Ball[], random: () => number): BowlState {
  return {
    balls,
    radius: radiusFor(balls.length),
    motion: 'rest',
    time: 0,
    shakeTime: 0,
    shakeEndsAt: 0,
    settleSince: 0,
    tilt: REST_TILT,
    random,
  }
}

/** Settled piles by `count|seed` (the size only caps the count), so a refill doesn't step again. */
const settledPiles = new Map<string, readonly Ball[]>()

/** The balls of `count` spawned from `seed`, after `PRE_SETTLE_STEPS` steps at rest. */
function settledPile(count: number, seed: number): readonly Ball[] {
  const key = `${count}|${seed}`
  let pile = settledPiles.get(key)
  if (!pile) {
    const random = seededRandom(seed)
    const state = restingState(Array.from({ length: count }, () => spawnBall(random)), random)
    for (let i = 0; i < PRE_SETTLE_STEPS; i++) step(state)
    pile = state.balls
    if (settledPiles.size >= SETTLED_PILES_KEPT) settledPiles.delete(settledPiles.keys().next().value as string)
    settledPiles.set(key, pile)
  }
  return pile
}

/** A bowl holding `ballCount(entries, size)` balls, dropped in and already at rest, at time 0. */
export function createBowl(entries: number, options: { size: BowlSize; seed: number }): BowlState {
  const count = ballCount(entries, options.size)
  const balls = settledPile(count, options.seed).map((ball) => ({ ...ball }))
  // At rest nothing draws from the generator, so after the settle it is just past the spawns.
  return restingState(balls, seededRandom(options.seed, count * DRAWS_PER_BALL))
}

// ---- Shaking

const SHAKE_PHASES = (() => {
  const random = seededRandom(SHAKE_PHASE_SEED)
  return Array.from({ length: 6 }, () => random() * Math.PI * 2)
})()

function shakeEnvelope(t: number, endsAt: number): number {
  const rampUp = Math.min(1, t / SHAKE_RAMP_UP)
  const fade = Math.max(0, Math.min(1, (endsAt - t) / SHAKE_FADE))
  return rampUp * fade
}

/** Writes the shaken bowl's displacement and turn at shake time `t` into `out`. */
function shakeAt(t: number, endsAt: number, out: Tilt): Tilt {
  const envelope = shakeEnvelope(t, endsAt)
  const w = 2 * Math.PI
  const p = SHAKE_PHASES
  out.x = envelope * (SHAKE.x1 * Math.sin(w * 2.6 * t + p[0]) + SHAKE.x2 * Math.sin(w * 4.1 * t + p[1]))
  out.y = envelope * (SHAKE.y1 * Math.sin(w * 3.3 * t + p[2]) + SHAKE.y2 * Math.sin(w * 5.7 * t + p[3]))
  out.angle = envelope * SHAKE.tilt * (Math.sin(w * 1.7 * t + p[4]) * 0.7 + Math.sin(w * 2.9 * t + p[5]) * 0.3)
  return out
}

/** Starts the shuffle: the bowl shakes until `stopShake`. */
export function startShake(state: BowlState): void {
  state.motion = 'shake'
  state.shakeTime = 0
  state.shakeEndsAt = Infinity
}

/** Ends the shuffle: the shake fades out while the pile settles, at rest within `SETTLE_MAX` seconds. */
export function stopShake(state: BowlState): void {
  if (state.motion !== 'shake') return
  state.motion = 'settle'
  state.settleSince = state.time
  state.shakeEndsAt = state.shakeTime + SHAKE_FADE
}

function isShaking(state: BowlState): boolean {
  return state.motion !== 'rest' && state.shakeTime < state.shakeEndsAt
}

const REST_GRAVITY: Vec = Object.freeze({ x: 0, y: GRAVITY })
/** Scratch for `apparentGravity`: stepping is synchronous, so one set serves every bowl. */
const shakenGravity: Vec = { x: 0, y: 0 }
const tiltBefore: Tilt = { x: 0, y: 0, angle: 0 }
const tiltAfter: Tilt = { x: 0, y: 0, angle: 0 }

/** Gravity in the bowl's own frame: the shake shows up as an inertial force and a turned gravity. */
function apparentGravity(state: BowlState): Vec {
  if (!isShaking(state)) {
    state.tilt = REST_TILT
    return REST_GRAVITY
  }
  if (state.tilt === REST_TILT) state.tilt = { x: 0, y: 0, angle: 0 }
  state.shakeTime += STEP_SECONDS
  const t = state.shakeTime
  const h = STEP_SECONDS
  const now = shakeAt(t, state.shakeEndsAt, state.tilt)
  const before = shakeAt(t - h, state.shakeEndsAt, tiltBefore)
  const after = shakeAt(t + h, state.shakeEndsAt, tiltAfter)
  const forceX = -(after.x - 2 * now.x + before.x) / (h * h)
  const forceY = GRAVITY - (after.y - 2 * now.y + before.y) / (h * h)
  const cos = Math.cos(-now.angle)
  const sin = Math.sin(-now.angle)
  shakenGravity.x = forceX * cos - forceY * sin
  shakenGravity.y = forceX * sin + forceY * cos
  return shakenGravity
}

// ---- Stepping

function integrate(state: BowlState, gravity: Vec): void {
  const damping = DAMPING[state.motion]
  const jitter = state.motion === 'shake'
  const dt2 = STEP_SECONDS * STEP_SECONDS
  for (const ball of state.balls) {
    if (ball.lift) continue
    const ax = gravity.x + (jitter ? (state.random() - 0.5) * SHAKE_JITTER : 0)
    const vx = (ball.x - ball.px) * damping
    const vy = (ball.y - ball.py) * damping
    ball.px = ball.x
    ball.py = ball.y
    ball.x += vx + ax * dt2
    ball.y += vy + gravity.y * dt2
  }
}

/** A uniform grid with cells one ball wide (2r), holding linked lists of ball indices. */
type Grid = { columns: number; rows: number; cell: number; head: Int32Array; next: Int32Array }

/** What `relax` reuses from step to step: built for one radius and ball count. */
type Scratch = { radius: number; count: number; grid: Grid; touched: Uint8Array }

const scratches = new WeakMap<BowlState, Scratch>()

function createGrid(radius: number, count: number): Grid {
  const cell = 2 * radius
  const { box } = FISHBOWL
  const columns = Math.ceil((box.x1 - box.x0) / cell) + 1
  const rows = Math.ceil((box.y1 - box.y0) / cell) + 1
  return { columns, rows, cell, head: new Int32Array(columns * rows), next: new Int32Array(count) }
}

/** The state's scratch, rebuilt when its radius or ball count changed, its touch marks cleared. */
function scratchFor(state: BowlState): Scratch {
  const count = state.balls.length
  let scratch = scratches.get(state)
  if (scratch?.radius !== state.radius || scratch.count !== count) {
    scratch = { radius: state.radius, count, grid: createGrid(state.radius, count), touched: new Uint8Array(count) }
    scratches.set(state, scratch)
  } else {
    scratch.touched.fill(0)
  }
  return scratch
}

function columnOf(grid: Grid, x: number): number {
  return Math.max(0, Math.min(grid.columns - 1, Math.floor((x - FISHBOWL.box.x0) / grid.cell)))
}

function rowOf(grid: Grid, y: number): number {
  return Math.max(0, Math.min(grid.rows - 1, Math.floor((y - FISHBOWL.box.y0) / grid.cell)))
}

function fillGrid(grid: Grid, balls: readonly Ball[]): void {
  grid.head.fill(-1)
  for (let i = 0; i < balls.length; i++) {
    const ball = balls[i]
    if (ball.lift) continue
    const cell = rowOf(grid, ball.y) * grid.columns + columnOf(grid, ball.x)
    grid.next[i] = grid.head[cell]
    grid.head[cell] = i
  }
}

function separate(a: Ball, b: Ball, radius: number): void {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const d2 = dx * dx + dy * dy
  if (d2 >= 4 * radius * radius || d2 < NEAR_ZERO) return
  const d = Math.sqrt(d2)
  const push = (2 * radius - d) / 2 / d
  a.x -= dx * push
  a.y -= dy * push
  b.x += dx * push
  b.y += dy * push
}

function separateNeighbours(state: BowlState, grid: Grid, i: number): void {
  const a = state.balls[i]
  const column = columnOf(grid, a.x)
  const row = rowOf(grid, a.y)
  for (let r = Math.max(0, row - 1); r <= Math.min(grid.rows - 1, row + 1); r++) {
    for (let c = Math.max(0, column - 1); c <= Math.min(grid.columns - 1, column + 1); c++) {
      for (let j = grid.head[r * grid.columns + c]; j !== -1; j = grid.next[j]) {
        if (j > i) separate(a, state.balls[j], state.radius)
      }
    }
  }
}

function separateOverlaps(state: BowlState, grid: Grid): void {
  fillGrid(grid, state.balls)
  for (let i = 0; i < state.balls.length; i++) {
    if (!state.balls[i].lift) separateNeighbours(state, grid, i)
  }
}

function isClearOfGlass(ball: Ball, radius: number): boolean {
  const dx = ball.x - FISHBOWL.pivot.x
  const dy = ball.y - FISHBOWL.pivot.y
  const reach = CLEAR_RADIUS - radius
  return reach > 0 && dx * dx + dy * dy < reach * reach
}

function returnToNearestWall(ball: Ball, radius: number): void {
  let nearest = SEGMENTS[0]
  let nearestDistance = Infinity
  for (const segment of SEGMENTS) {
    const distance = distanceToSegment(segment, ball.x, ball.y)
    if (distance < nearestDistance) {
      nearestDistance = distance
      nearest = segment
    }
  }
  const along = alongSegment(nearest, ball.x, ball.y)
  ball.x = nearest.ax + nearest.dx * along + nearest.nx * radius
  ball.y = nearest.ay + nearest.dy * along + nearest.ny * radius
}

/** Pushes a ball out of one segment of glass; true when it was touching it. */
function pushOffSegment(ball: Ball, segment: Segment, radius: number): boolean {
  if (!isNearSegment(segment, ball.x, ball.y, radius)) return false
  const along = alongSegment(segment, ball.x, ball.y)
  const ox = ball.x - (segment.ax + segment.dx * along)
  const oy = ball.y - (segment.ay + segment.dy * along)
  const distance = Math.sqrt(ox * ox + oy * oy)
  if (distance >= radius || distance <= NEAR_ZERO) return false
  ball.x += (ox / distance) * (radius - distance)
  ball.y += (oy / distance) * (radius - distance)
  return true
}

/**
 * Pushes a ball off the segments of one side within `reach` of its height, in outline order. Each
 * push moves the ball less than its radius, so a reach of two radii finds every segment it can
 * touch while being pushed.
 */
function pushOffSide(ball: Ball, side: Side, radius: number, reach: number): boolean {
  const first = firstPast(side, (s) => s.box.y1 > ball.y - reach)
  const end = firstPast(side, (s) => s.box.y0 >= ball.y + reach)
  let touched = false
  if (side.reversed) {
    for (let i = end - 1; i >= first; i--) touched = pushOffSegment(ball, side.segments[i], radius) || touched
  } else {
    for (let i = first; i < end; i++) touched = pushOffSegment(ball, side.segments[i], radius) || touched
  }
  return touched
}

function pushOffWalls(ball: Ball, radius: number): boolean {
  const reach = 2 * radius
  const nearLeft = ball.x - reach < LEFT_WALL.x1
  const nearRight = ball.x + reach > RIGHT_WALL.x0
  const left = nearLeft && pushOffSide(ball, LEFT_WALL, radius, reach)
  const right = nearRight && pushOffSide(ball, RIGHT_WALL, radius, reach)
  return left || right
}

/** Keeps a ball in the glass, clear of its thickness, and under the lid; true when it touched either. */
function contain(ball: Ball, radius: number): boolean {
  let touched = false
  if (ball.y < FISHBOWL.rim + radius) {
    ball.y = FISHBOWL.rim + radius
    touched = true
  }
  const reach = radius + GLASS_THICKNESS
  if (isClearOfGlass(ball, reach)) return touched
  if (!isInsideGlass(ball)) {
    returnToNearestWall(ball, reach)
    return true
  }
  return pushOffWalls(ball, reach) || touched
}

/** Separates overlapping balls and keeps them in the glass; returns which balls touched the glass. */
function relax(state: BowlState): Uint8Array {
  const { grid, touched } = scratchFor(state)
  for (let pass = 0; pass < RELAXATION_PASSES; pass++) {
    separateOverlaps(state, grid)
    for (let i = 0; i < state.balls.length; i++) {
      const ball = state.balls[i]
      if (!ball.lift && contain(ball, state.radius)) touched[i] = 1
    }
  }
  return touched
}

function limitVelocities(state: BowlState, touched: Uint8Array): void {
  const maxSpeed = state.radius * MAX_SPEED_PER_RADIUS
  const friction = state.motion === 'shake' ? GLASS_FRICTION_SHAKING : GLASS_FRICTION
  state.balls.forEach((ball, i) => {
    if (ball.lift) return
    let vx = ball.x - ball.px
    let vy = ball.y - ball.py
    if (touched[i]) {
      vx *= friction
      vy *= friction
    }
    const speed = Math.sqrt(vx * vx + vy * vy)
    if (speed > maxSpeed) {
      vx *= maxSpeed / speed
      vy *= maxSpeed / speed
    }
    ball.px = ball.x - vx
    ball.py = ball.y - vy
  })
}

/** The speed of the fastest ball in the pool, in world units per second. */
function stillness(state: BowlState): number {
  let fastest = 0
  for (const ball of state.balls) {
    if (ball.lift) continue
    const vx = ball.x - ball.px
    const vy = ball.y - ball.py
    fastest = Math.max(fastest, vx * vx + vy * vy)
  }
  return Math.sqrt(fastest) / STEP_SECONDS
}

/** Whether no ball in the pool is moving faster than reads as still. */
export function isStill(state: BowlState): boolean {
  return stillness(state) < STILLNESS
}

function hasSettled(state: BowlState): boolean {
  const settling = state.time - state.settleSince
  return settling >= SETTLE_MAX || (settling >= SETTLE_MIN && isStill(state))
}

function comeToRestWhenSettled(state: BowlState): void {
  if (state.motion !== 'settle' || !hasSettled(state)) return
  state.motion = 'rest'
  state.tilt = REST_TILT
}

/** Advances the pile one fixed step of `STEP_SECONDS`. */
export function step(state: BowlState): void {
  state.time += STEP_SECONDS
  integrate(state, apparentGravity(state))
  limitVelocities(state, relax(state))
  comeToRestWhenSettled(state)
}

/** Whether the pile has settled after a shake (or never moved). */
export function isAtRest(state: BowlState): boolean {
  return state.motion === 'rest'
}

// ---- Lifting winners

function assertLiftPlan(plan: LiftPlan): void {
  if (!Number.isInteger(plan.count) || plan.count < 0) {
    throw new RangeError(`count must be a whole number ≥ 0, not ${plan.count}`)
  }
  if (!(plan.stagger >= 0) || !(plan.duration >= 0)) {
    throw new RangeError('stagger and duration must be ≥ 0 seconds')
  }
}

/** `count` distinct balls from the pool (all of them if fewer), by a seeded partial shuffle. */
function pickBalls(pool: readonly Ball[], count: number, seed: number): Ball[] {
  const random = seededRandom(seed)
  const picked = [...pool]
  const take = Math.min(count, picked.length)
  for (let i = 0; i < take; i++) {
    const j = i + Math.floor(random() * (picked.length - i))
    ;[picked[i], picked[j]] = [picked[j], picked[i]]
  }
  return picked.slice(0, take)
}

/**
 * Lifts `count` balls (or as many as are left), picked with the plan's own seed. Lift `i` starts at
 * `time + i × stagger`. Lifted balls leave the physics at once. Returns the new lifts in order.
 */
export function liftWinners(state: BowlState, plan: LiftPlan): Lift[] {
  assertLiftPlan(plan)
  const pool = state.balls.filter((ball) => !ball.lift)
  return pickBalls(pool, plan.count, plan.seed).map((ball, order) => {
    const startsAt = state.time + order * plan.stagger
    const lift = { order, startsAt, duration: plan.duration, from: { x: ball.x, y: ball.y } }
    ball.lift = lift
    return lift
  })
}

function hasLanded(lift: Lift, time: number): boolean {
  return time >= lift.startsAt + lift.duration
}

/** Winners leave the pool for good: drops every lifted ball whose flight has ended by `time`. */
export function removeLanded(state: BowlState, time: number = state.time): void {
  state.balls = state.balls.filter((ball) => !ball.lift || !hasLanded(ball.lift, time))
}

const EASE_ITERATIONS = 20
const RISE_SHARE = 0.45

function bezierAxis(a: number, b: number, t: number): number {
  const m = 1 - t
  return 3 * a * m * m * t + 3 * b * m * t * t + t * t * t
}

/** cubic-bezier(.2, .8, .2, 1), the brand's lift curve: `k` and the result on 0..1. */
export function easeLift(k: number): number {
  let lo = 0
  let hi = 1
  for (let i = 0; i < EASE_ITERATIONS; i++) {
    const mid = (lo + hi) / 2
    if (bezierAxis(0.2, 0.2, mid) < k) lo = mid
    else hi = mid
  }
  return bezierAxis(0.8, 1, (lo + hi) / 2)
}

/** How far along its flight a lift is at `time`: 0 before it starts, 1 once landed, eased between. */
export function liftProgress(lift: Lift, time: number): number {
  if (time <= lift.startsAt) return 0
  if (hasLanded(lift, time)) return 1
  return easeLift((time - lift.startsAt) / lift.duration)
}

/** A point on a winner's flight: up to the mouth, then an arc down onto `to`. */
export function flightPoint(from: Vec, mouth: Vec, to: Vec, progress: number): Vec {
  if (progress < RISE_SHARE) {
    const u = progress / RISE_SHARE
    const sideways = u * u * (3 - 2 * u)
    return { x: from.x + (mouth.x - from.x) * sideways, y: from.y + (mouth.y - from.y) * u }
  }
  const u = (progress - RISE_SHARE) / (1 - RISE_SHARE)
  const m = 1 - u
  return {
    x: m * m * mouth.x + 2 * m * u * mouth.x + u * u * to.x,
    y: m * m * mouth.y + 2 * m * u * to.y + u * u * to.y,
  }
}

// ---- Placing on screen

/** The stage bowl shrinks to make room for winners; the other sizes keep theirs. */
export function bowlScale(size: BowlSize, phase: BowlPhase, winners: number): number {
  if (size !== 'stage' || (phase !== 'revealing' && phase !== 'done')) return 1
  return winners <= FEW_WINNERS ? STAGE_REVEAL_SCALE : STAGE_GRID_SCALE
}

/** World → CSS px for a box: the bowl fitted in it, times `scale`, bottom-centred. */
export function fitView(box: { width: number; height: number }, scale: number): View {
  const world = FISHBOWL.box
  const worldWidth = world.x1 - world.x0
  const worldHeight = world.y1 - world.y0
  const s = Math.min(box.width / worldWidth, box.height / worldHeight) * scale
  return {
    scale: s,
    offsetX: (box.width - worldWidth * s) / 2 - world.x0 * s,
    offsetY: box.height - worldHeight * s - world.y0 * s,
  }
}

/** A world point in the view's CSS px. */
export function toView(view: View, point: Vec): Vec {
  return { x: view.offsetX + point.x * view.scale, y: view.offsetY + point.y * view.scale }
}
