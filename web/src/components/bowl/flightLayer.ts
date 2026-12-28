import { type BowlPalette, cappedDpr, type Flight, paintFlights } from './render'

/**
 * A fixed canvas over the whole viewport (see `.bowl-flights` in bowl.css), on `document.body`
 * only while winners are in flight, so they can land on any element of the page: a projector
 * tile, a console row. Clicks pass through it.
 */
export class FlightLayer {
  private canvas: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private dpr = 1

  /** Puts the layer on the page; false when it has no 2D context. */
  show(): boolean {
    if (this.ctx) return true
    const canvas = document.createElement('canvas')
    canvas.className = 'bowl-flights'
    canvas.setAttribute('aria-hidden', 'true')
    let ctx: CanvasRenderingContext2D | null = null
    try {
      ctx = canvas.getContext('2d')
    } catch {
      ctx = null
    }
    if (!ctx) return false
    document.body.append(canvas)
    this.canvas = canvas
    this.ctx = ctx
    return true
  }

  hide(): void {
    this.canvas?.remove()
    this.canvas = null
    this.ctx = null
  }

  paint(flights: readonly Flight[], palette: BowlPalette): void {
    const { canvas, ctx } = this
    if (!canvas || !ctx) return
    this.fitViewport(canvas)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    paintFlights(ctx, flights, palette, this.dpr)
  }

  private fitViewport(canvas: HTMLCanvasElement): void {
    const width = window.innerWidth
    const height = window.innerHeight
    this.dpr = cappedDpr(window.devicePixelRatio, width, height)
    const pixelWidth = Math.round(width * this.dpr)
    const pixelHeight = Math.round(height * this.dpr)
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight
  }
}
