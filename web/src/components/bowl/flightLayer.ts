import { beginFrame, type BowlPalette, cappedDpr, context2d, fitBackingStore, type Flight, paintFlights } from './render'

/**
 * A fixed canvas over the whole viewport (see `.bowl-flights` in bowl.css), on `document.body`
 * only while winners are in flight, so they can land on any element of the page: a projector
 * tile, a console row. Clicks pass through it.
 */
export class FlightLayer {
  private ctx: CanvasRenderingContext2D | null = null

  /** Puts the layer on the page; false when it has no 2D context. */
  show(): boolean {
    if (this.ctx) return true
    const canvas = document.createElement('canvas')
    canvas.className = 'bowl-flights'
    canvas.setAttribute('aria-hidden', 'true')
    const ctx = context2d(canvas)
    if (!ctx) return false
    document.body.append(canvas)
    this.ctx = ctx
    return true
  }

  hide(): void {
    this.ctx?.canvas.remove()
    this.ctx = null
  }

  paint(flights: readonly Flight[], palette: BowlPalette): void {
    const { ctx } = this
    if (!ctx) return
    const width = window.innerWidth
    const height = window.innerHeight
    const dpr = cappedDpr(window.devicePixelRatio, width, height)
    fitBackingStore(ctx.canvas, { width, height, dpr })
    beginFrame(ctx, dpr)
    paintFlights(ctx, flights, palette, dpr)
  }
}
