/**
 * Paints a `BowlState` on a canvas: the fishbowl's glass, the pile of balls inside it, its shadow,
 * and the winners' gold balls in flight. Ported from the prototype's renderer
 * (plans/prototypes/bowl-kit.js). Colours come from the `--bowl-*` and `--gold-ball-*` tokens,
 * resolved in the bowl's own subtree, so this file holds token names, never colours.
 *
 * Cost: the glass (back and front), the floor and the balls are drawn once into cached sprites per
 * palette, pixel scale and ball radius. A frame is then one `drawImage` per ball and a few more.
 */
import { type Ball, type BowlState, FISHBOWL, type View } from './engine'

export const PALETTE_TOKENS = {
  glass: '--bowl-glass',
  glassSide: '--bowl-glass-side',
  glassClear: '--bowl-glass-clear',
  glassFade: '--bowl-glass-fade',
  glassDepth: '--bowl-glass-depth',
  glassEdge: '--bowl-glass-edge',
  wallInner: '--bowl-wall-inner',
  rim: '--bowl-rim',
  rimBack: '--bowl-rim-back',
  rimOuter: '--bowl-rim-outer',
  baseLine: '--bowl-base-line',
  shade: '--bowl-shade',
  shadeFade: '--bowl-shade-fade',
  front: '--bowl-front',
  shine: '--bowl-shine',
  glint: '--bowl-glint',
  glintFade: '--bowl-glint-fade',
  floorShadow: '--bowl-floor-shadow',
  floorLight: '--bowl-floor-light',
  foot: '--bowl-foot',
  ballLight: '--bowl-ball-light',
  ballMid: '--bowl-ball-mid',
  ballShade: '--bowl-ball-shade',
  ballEdge: '--bowl-ball-edge',
  ballOutline: '--bowl-ball-outline',
  ballDepth: '--bowl-ball-depth',
  ballGlint: '--bowl-ball-glint',
  goldLight: '--gold-ball-light',
  goldMid: '--gold-ball-mid',
  goldDeep: '--gold-ball-deep',
  goldGlow: '--gold-ball-glow',
  goldEdge: '--gold-ball-edge',
  goldBurst: '--gold-ball-burst',
} as const satisfies Record<string, `--${string}`>

export type PaletteKey = keyof typeof PALETTE_TOKENS
/** Resolved colour strings, one per token. */
export type BowlPalette = Record<PaletteKey, string>

const CLEAR = 'transparent'

/**
 * The palette as the bowl's own subtree resolves it: a hidden probe inside `host` takes each token
 * as its colour, so `light-dark()` follows the scheme there (`.theme-dark`, `.projector--light`),
 * not the document's.
 */
export function readPalette(host: HTMLElement): BowlPalette {
  const probe = document.createElement('span')
  probe.hidden = true
  host.append(probe)
  const computed = getComputedStyle(probe)
  const palette = {} as BowlPalette
  for (const key of Object.keys(PALETTE_TOKENS) as PaletteKey[]) {
    probe.style.color = `var(${PALETTE_TOKENS[key]})`
    palette[key] = computed.color
  }
  probe.remove()
  return palette
}

const MAX_DPR = 2
const MAX_BACKING_PIXELS = 2_500_000

/** The device pixel ratio to draw at: at most 2, and at most 2.5 Mpx of backing store. */
export function cappedDpr(devicePixelRatio: number, width: number, height: number): number {
  const ratio = Math.min(devicePixelRatio > 0 ? devicePixelRatio : 1, MAX_DPR)
  const area = width * height
  return area > 0 ? Math.min(ratio, Math.sqrt(MAX_BACKING_PIXELS / area)) : ratio
}

// ---- The shape, as the drawing needs it

const { outline, normals, opening, foot, pivot, glassRadius: R, box } = FISHBOWL
const CX = opening.centre.x
const RIM = opening.centre.y
const RX = opening.radiusX
const RY = opening.radiusY
const LIP_X = RX + 5
const LIP_Y = RY + 2
const GLASS_PAD = 40
const LAYER = {
  x: box.x0 - GLASS_PAD,
  y: box.y0 - GLASS_PAD,
  width: box.x1 - box.x0 + 2 * GLASS_PAD,
  height: box.y1 - box.y0 + 2 * GLASS_PAD,
}
const SHADOW = { x: CX, y: FISHBOWL.floor + 6, radius: (FISHBOWL.right - FISHBOWL.left) * 0.42, squash: 0.09 }
const FLOOR_LIGHT = { x: CX + 30, y: FISHBOWL.floor + 4, radius: R * 0.4, squash: 0.1 }
const DEPTH_LEVELS = 4
const GLOW_BLUR = 20

type Pool = typeof SHADOW
type Arc = { x: number; y: number; rx: number; ry: number; from: number; to: number }

/** The glass silhouette: the back half of the opening, then down and round the bowl. */
function traceBody(path: CanvasRenderingContext2D | Path2D): void {
  path.ellipse(CX, RIM, RX, RY, 0, Math.PI, Math.PI * 2)
  for (let i = outline.length - 1; i >= 0; i--) path.lineTo(outline[i].x, outline[i].y)
  path.closePath()
}

/** The outline from `from` to `to` (fractions of its length), `inset` world units inside the glass. */
function traceAlongGlass(ctx: CanvasRenderingContext2D, inset: number, from = 0, to = 1): void {
  const first = Math.floor(from * (outline.length - 1))
  const last = Math.floor(to * (outline.length - 1))
  ctx.beginPath()
  for (let i = first; i <= last; i++) {
    const x = outline[i].x + normals[i].x * inset
    const y = outline[i].y + normals[i].y * inset
    if (i === first) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
}

function strokeShine(ctx: CanvasRenderingContext2D, from: number, to: number, inset: number, width: number): void {
  traceAlongGlass(ctx, inset, from, to)
  ctx.lineWidth = width
  ctx.stroke()
}

function strokeArc(ctx: CanvasRenderingContext2D, arc: Arc, width: number, colour: string): void {
  ctx.beginPath()
  ctx.ellipse(arc.x, arc.y, arc.rx, arc.ry, 0, arc.from, arc.to)
  ctx.lineWidth = width
  ctx.strokeStyle = colour
  ctx.stroke()
}

const BACK_OF_LIP: Arc = { x: CX, y: RIM, rx: LIP_X, ry: LIP_Y, from: Math.PI, to: Math.PI * 2 }
const BACK_OF_OPENING: Arc = { x: CX, y: RIM, rx: RX, ry: RY, from: Math.PI, to: Math.PI * 2 }
const BACK_OF_FLOOR: Arc = { x: CX, y: foot.y, rx: foot.width, ry: foot.radiusY, from: Math.PI, to: Math.PI * 2 }
const FRONT_OF_LIP: Arc = { x: CX, y: RIM, rx: LIP_X, ry: LIP_Y, from: -0.06, to: Math.PI + 0.06 }
const LIP_GLINT: Arc = { x: CX, y: RIM - 3, rx: LIP_X, ry: LIP_Y, from: Math.PI * 0.6, to: Math.PI * 0.82 }

function drawFoot(ctx: CanvasRenderingContext2D, palette: BowlPalette): void {
  ctx.beginPath()
  ctx.ellipse(CX, foot.y + 12, foot.width * 0.9, foot.radiusY + 6, 0, 0, Math.PI * 2)
  ctx.fillStyle = palette.foot
  ctx.fill()
  ctx.lineWidth = 5
  ctx.strokeStyle = palette.glass
  ctx.stroke()
}

/** The glass tinted brighter at its edges (seen edge-on), darker toward the bottom. */
function fillGlass(ctx: CanvasRenderingContext2D, palette: BowlPalette): void {
  const sides = ctx.createLinearGradient(FISHBOWL.left, 0, FISHBOWL.right, 0)
  sides.addColorStop(0, palette.glassSide)
  sides.addColorStop(0.18, palette.glassClear)
  sides.addColorStop(0.82, palette.glassClear)
  sides.addColorStop(1, palette.glassSide)
  const depth = ctx.createLinearGradient(0, RIM, 0, FISHBOWL.bottom)
  depth.addColorStop(0, CLEAR)
  depth.addColorStop(1, palette.glassDepth)
  const edge = ctx.createRadialGradient(pivot.x, pivot.y, R * 0.62, pivot.x, pivot.y, R * 1.02)
  edge.addColorStop(0, palette.glassFade)
  edge.addColorStop(1, palette.glassEdge)
  ctx.beginPath()
  traceBody(ctx)
  for (const fill of [sides, depth, edge]) {
    ctx.fillStyle = fill
    ctx.fill()
  }
}

/** Behind the balls: the foot, the tinted glass, the back of the rim and the inner floor. */
function drawBackGlass(ctx: CanvasRenderingContext2D, palette: BowlPalette): void {
  drawFoot(ctx, palette)
  fillGlass(ctx, palette)
  strokeArc(ctx, BACK_OF_LIP, 11, palette.rimOuter)
  strokeArc(ctx, BACK_OF_OPENING, 3, palette.rim)
  strokeArc(ctx, BACK_OF_FLOOR, 2.5, palette.baseLine)
}

/** Balls darken as the glass curves away; a faint film over them reads as the front of the glass. */
function veilBalls(ctx: CanvasRenderingContext2D, palette: BowlPalette): void {
  const shade = ctx.createRadialGradient(CX - R * 0.15, pivot.y - R * 0.2, R * 0.42, CX, pivot.y, R * 1.05)
  shade.addColorStop(0, palette.shadeFade)
  shade.addColorStop(1, palette.shade)
  ctx.beginPath()
  traceBody(ctx)
  ctx.fillStyle = shade
  ctx.fill()

  traceAlongGlass(ctx, 0)
  ctx.ellipse(CX, RIM, RX, RY, 0, 0, Math.PI)
  ctx.closePath()
  ctx.fillStyle = palette.front
  ctx.fill()
}

/** The glass wall, with an inner line for its thickness, and the front of the rolled lip. */
function strokeWall(ctx: CanvasRenderingContext2D, palette: BowlPalette): void {
  traceAlongGlass(ctx, 0)
  ctx.lineWidth = 12
  ctx.lineCap = 'butt'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = palette.glass
  ctx.stroke()
  traceAlongGlass(ctx, 11)
  ctx.lineWidth = 2.5
  ctx.strokeStyle = palette.wallInner
  ctx.stroke()
  ctx.lineCap = 'round'
  strokeArc(ctx, FRONT_OF_LIP, 16, palette.glass)
  strokeArc(ctx, BACK_OF_LIP, 3, palette.rimBack)
}

/** A soft window reflection on the curve of the glass. */
function drawWindowGlint(ctx: CanvasRenderingContext2D, palette: BowlPalette): void {
  ctx.save()
  ctx.translate(CX - R * 0.5, pivot.y - R * 0.36)
  ctx.rotate(-0.55)
  ctx.scale(1, 2.6)
  const glint = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 0.11)
  glint.addColorStop(0, palette.glint)
  glint.addColorStop(1, palette.glintFade)
  ctx.beginPath()
  ctx.arc(0, 0, R * 0.11, 0, Math.PI * 2)
  ctx.fillStyle = glint
  ctx.fill()
  ctx.restore()
}

/** Over the balls: shade and film, the wall and lip, then the highlights. */
function drawFrontGlass(ctx: CanvasRenderingContext2D, palette: BowlPalette): void {
  veilBalls(ctx, palette)
  strokeWall(ctx, palette)
  ctx.strokeStyle = palette.shine
  strokeShine(ctx, 0.1, 0.34, 26, 12)
  strokeShine(ctx, 0.7, 0.8, 22, 6)
  drawWindowGlint(ctx, palette)
  strokeArc(ctx, LIP_GLINT, 4, palette.shine)
}

/** A soft ellipse on the floor, `from` at its centre fading to `to`. */
function drawFloorPool(ctx: CanvasRenderingContext2D, pool: Pool, from: string, to: string): void {
  ctx.save()
  ctx.translate(0, pool.y)
  ctx.scale(1, pool.squash)
  ctx.translate(0, -pool.y)
  const gradient = ctx.createRadialGradient(pool.x, pool.y, 0, pool.x, pool.y, pool.radius)
  gradient.addColorStop(0, from)
  gradient.addColorStop(1, to)
  ctx.beginPath()
  ctx.arc(pool.x, pool.y, pool.radius, 0, Math.PI * 2)
  ctx.fillStyle = gradient
  ctx.fill()
  ctx.restore()
}

/** One shaded ball centred at (`centre`, `centre`), a little darker per step back (level 0 is the back). */
function drawBall(ctx: CanvasRenderingContext2D, centre: number, radius: number, level: number, palette: BowlPalette): void {
  const body = ctx.createRadialGradient(centre - radius * 0.35, centre - radius * 0.4, radius * 0.05, centre, centre, radius)
  body.addColorStop(0, palette.ballLight)
  body.addColorStop(0.45, palette.ballMid)
  body.addColorStop(0.85, palette.ballShade)
  body.addColorStop(1, palette.ballEdge)
  ctx.beginPath()
  ctx.arc(centre, centre, radius - 0.5, 0, Math.PI * 2)
  ctx.fillStyle = body
  ctx.fill()
  ctx.fillStyle = palette.ballDepth
  for (let step = level; step < DEPTH_LEVELS - 1; step++) ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = palette.ballOutline
  ctx.stroke()
  ctx.beginPath()
  ctx.ellipse(centre - radius * 0.36, centre - radius * 0.4, radius * 0.2, radius * 0.12, -0.6, 0, Math.PI * 2)
  ctx.fillStyle = palette.ballGlint
  ctx.fill()
}

// ---- Sprites

type Area = { x: number; y: number; width: number; height: number }
/** An offscreen bitmap standing for an area of the world. */
type Sprite = Area & { image: HTMLCanvasElement }

function createSprite(area: Area, pixelScale: number, draw: (ctx: CanvasRenderingContext2D) => void): Sprite | null {
  const image = document.createElement('canvas')
  image.width = Math.max(1, Math.ceil(area.width * pixelScale))
  image.height = Math.max(1, Math.ceil(area.height * pixelScale))
  const ctx = image.getContext('2d')
  if (!ctx) return null
  ctx.setTransform(pixelScale, 0, 0, pixelScale, -area.x * pixelScale, -area.y * pixelScale)
  draw(ctx)
  return { image, ...area }
}

function poolArea(pool: Pool): Area {
  const height = pool.radius * pool.squash
  return { x: pool.x - pool.radius, y: pool.y - height, width: 2 * pool.radius, height: 2 * height }
}

type GlassSprites = { key: string; shadow: Sprite | null; light: Sprite | null; back: Sprite | null; front: Sprite | null }
type BallSprites = { key: string; diameter: number; levels: (Sprite | null)[] }

function glassSprites(key: string, palette: BowlPalette, pixelScale: number): GlassSprites {
  return {
    key,
    shadow: createSprite(poolArea(SHADOW), pixelScale, (ctx) => drawFloorPool(ctx, SHADOW, palette.floorShadow, CLEAR)),
    light: createSprite(poolArea(FLOOR_LIGHT), pixelScale, (ctx) =>
      drawFloorPool(ctx, FLOOR_LIGHT, palette.floorLight, palette.glassFade),
    ),
    back: createSprite(LAYER, pixelScale, (ctx) => drawBackGlass(ctx, palette)),
    front: createSprite(LAYER, pixelScale, (ctx) => drawFrontGlass(ctx, palette)),
  }
}

function ballSprites(key: string, palette: BowlPalette, pixelScale: number, radius: number): BallSprites {
  const diameter = Math.ceil(radius * 2 + 4)
  const area = { x: 0, y: 0, width: diameter, height: diameter }
  const levels = Array.from({ length: DEPTH_LEVELS }, (_, level) =>
    createSprite(area, pixelScale, (ctx) => drawBall(ctx, diameter / 2, radius, level, palette)),
  )
  return { key, diameter, levels }
}

/** Device pixels per world unit, rounded up to quarter-octave steps, so a shrinking bowl
 * rebuilds its sprites a few times rather than every frame. */
function spriteScale(view: View, dpr: number): number {
  const exact = Math.max(view.scale * dpr, 0.05)
  return 2 ** (Math.ceil(Math.log2(exact) * 4) / 4)
}

function paletteKey(palette: BowlPalette): string {
  return Object.values(palette).join('|')
}

function drawSprite(ctx: CanvasRenderingContext2D, sprite: Sprite | null, offsetX = 0): void {
  if (sprite) ctx.drawImage(sprite.image, sprite.x + offsetX, sprite.y, sprite.width, sprite.height)
}

let innerGlass: Path2D | null = null

/** The inside of the glass, where balls may show (made on first use: Path2D is browser-only). */
function innerGlassPath(): Path2D {
  if (!innerGlass) {
    innerGlass = new Path2D()
    traceBody(innerGlass)
  }
  return innerGlass
}

export type CanvasSize = { width: number; height: number; dpr: number }

/** Draws one bowl on one canvas, caching what doesn't change between frames. */
export class BowlPainter {
  private size: CanvasSize = { width: 0, height: 0, dpr: 1 }
  private glass: GlassSprites | null = null
  private balls: BallSprites | null = null
  private sortedFrom: readonly Ball[] | null = null
  private sorted: Ball[] = []

  private readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D

  private constructor(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
    this.canvas = canvas
    this.ctx = ctx
  }

  /** A painter for `canvas`, or null when it has no 2D context (jsdom, a blocked canvas). */
  static for(canvas: HTMLCanvasElement): BowlPainter | null {
    try {
      const ctx = canvas.getContext('2d')
      return ctx ? new BowlPainter(canvas, ctx) : null
    } catch {
      return null
    }
  }

  /** Sizes the backing store to `width × height` CSS px at `dpr`. */
  resize(size: CanvasSize): void {
    this.size = size
    const width = Math.max(1, Math.round(size.width * size.dpr))
    const height = Math.max(1, Math.round(size.height * size.dpr))
    if (this.canvas.width !== width) this.canvas.width = width
    if (this.canvas.height !== height) this.canvas.height = height
  }

  paint(state: BowlState, view: View, palette: BowlPalette): void {
    const { ctx } = this
    const { dpr } = this.size
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    const pixelScale = spriteScale(view, dpr)
    const glass = this.glassFor(palette, pixelScale)
    const balls = this.ballsFor(palette, pixelScale, state.radius)
    ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.offsetX, dpr * view.offsetY)

    drawSprite(ctx, glass.shadow)
    drawSprite(ctx, glass.light, state.tilt.x)
    ctx.save()
    ctx.translate(pivot.x + state.tilt.x, pivot.y + state.tilt.y)
    ctx.rotate(state.tilt.angle)
    ctx.translate(-pivot.x, -pivot.y)
    drawSprite(ctx, glass.back)
    ctx.save()
    ctx.clip(innerGlassPath())
    this.drawPile(state, balls)
    ctx.restore()
    drawSprite(ctx, glass.front)
    ctx.restore()
  }

  /** The balls back to front; a lifted ball stays where it was until its flight starts. */
  private drawPile(state: BowlState, sprites: BallSprites): void {
    const half = sprites.diameter / 2
    for (const ball of this.depthOrder(state.balls)) {
      if (ball.lift && state.time >= ball.lift.startsAt) continue
      const sprite = sprites.levels[Math.min(DEPTH_LEVELS - 1, Math.floor(ball.depth * DEPTH_LEVELS))]
      const at = ball.lift ? ball.lift.from : ball
      if (sprite) this.ctx.drawImage(sprite.image, at.x - half, at.y - half, sprites.diameter, sprites.diameter)
    }
  }

  private depthOrder(balls: readonly Ball[]): readonly Ball[] {
    if (this.sortedFrom !== balls || this.sorted.length !== balls.length) {
      this.sortedFrom = balls
      this.sorted = [...balls].sort((a, b) => a.depth - b.depth)
    }
    return this.sorted
  }

  private glassFor(palette: BowlPalette, pixelScale: number): GlassSprites {
    const key = `${paletteKey(palette)}@${pixelScale}`
    if (this.glass?.key !== key) this.glass = glassSprites(key, palette, pixelScale)
    return this.glass
  }

  private ballsFor(palette: BowlPalette, pixelScale: number, radius: number): BallSprites {
    const key = `${paletteKey(palette)}@${pixelScale}/${radius}`
    if (this.balls?.key !== key) this.balls = ballSprites(key, palette, pixelScale, radius)
    return this.balls
  }
}

// ---- Flights

/** The ring that pops where a winner leaves the pile, at its `radius` now, `progress` 0..1 through its life. */
export type Burst = { x: number; y: number; radius: number; progress: number }
/** A winner's gold ball on its way to its target, in CSS px, with the ring it left behind. */
export type Flight = { x: number; y: number; radius: number; opacity: number; burst: Burst | null }

function drawBurst(ctx: CanvasRenderingContext2D, burst: Burst, palette: BowlPalette): void {
  const fade = 1 - burst.progress
  ctx.globalAlpha = fade
  ctx.beginPath()
  ctx.arc(burst.x, burst.y, burst.radius, 0, Math.PI * 2)
  ctx.lineWidth = 3 * fade
  ctx.strokeStyle = palette.goldBurst
  ctx.stroke()
  ctx.globalAlpha = 1
}

function drawWinnerBall(ctx: CanvasRenderingContext2D, flight: Flight, palette: BowlPalette, dpr: number): void {
  const { x, y, radius } = flight
  const body = ctx.createRadialGradient(x - radius * 0.35, y - radius * 0.4, radius * 0.1, x, y, radius)
  body.addColorStop(0, palette.goldLight)
  body.addColorStop(0.45, palette.goldMid)
  body.addColorStop(1, palette.goldDeep)
  ctx.globalAlpha = flight.opacity
  ctx.save()
  ctx.shadowColor = palette.goldGlow
  ctx.shadowBlur = GLOW_BLUR * dpr
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.fillStyle = body
  ctx.fill()
  ctx.restore()
  ctx.lineWidth = 1.5
  ctx.strokeStyle = palette.goldEdge
  ctx.stroke()
  ctx.globalAlpha = 1
}

/** The winners in flight and their bursts, on a context already scaled to CSS px. */
export function paintFlights(
  ctx: CanvasRenderingContext2D,
  flights: readonly Flight[],
  palette: BowlPalette,
  dpr = 1,
): void {
  for (const flight of flights) {
    if (flight.burst) drawBurst(ctx, flight.burst, palette)
    drawWinnerBall(ctx, flight, palette, dpr)
  }
}
