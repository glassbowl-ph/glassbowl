import './bowl.css'

/** The glass, in a 64-unit box: a round body open wide at the top, as the canvas draws it. */
const CENTRE = { x: 32, y: 35 }
const RADIUS = 24
const RIM_Y = 17
const RIM_HALF = Math.sqrt(RADIUS ** 2 - (CENTRE.y - RIM_Y) ** 2)
const BODY = `M${round(CENTRE.x - RIM_HALF)} ${RIM_Y}A${RADIUS} ${RADIUS} 0 1 0 ${round(CENTRE.x + RIM_HALF)} ${RIM_Y}`
const BALL = 1.9
/** Rows of the resting pile, from the floor up (a ball's height apart, as balls stack): just under
 * half full, as the canvas's bowl rests. */
const ROWS = 6

/** Where the resting balls sit: packed rows on the bowl's floor, each ball inside the glass.
 * Worked out once, the same on every render, so the pre-rendered markup hydrates unchanged. */
const BALLS: readonly { x: number; y: number }[] = (() => {
  const balls: { x: number; y: number }[] = []
  const floor = CENTRE.y + RADIUS - 1 - BALL
  const inside = RADIUS - 1.1 - BALL
  for (let row = ROWS - 1; row >= 0; row -= 1) {
    const y = floor - row * BALL * Math.sqrt(3)
    const offset = row % 2 === 0 ? 0 : BALL
    for (let x = CENTRE.x + offset - RADIUS; x <= CENTRE.x + RADIUS; x += BALL * 2) {
      if (Math.hypot(x - CENTRE.x, y - CENTRE.y) <= inside) balls.push({ x: round(x), y: round(y) })
    }
  }
  return balls
})()

function round(n: number) {
  return Math.round(n * 100) / 100
}

/** The bowl drawn still, with off-white balls resting in it: for a picture of a draw where no
 * canvas runs (how it works' per-step pictures). No gold, as gold marks only winners. Decorative. */
export function BowlStill({ size = 112 }: { size?: number }) {
  return (
    <svg className="bowl-still" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <ellipse className="bowl-still__shadow" cx="32" cy="61.2" rx="15" ry="1.8" />
      <path className="bowl-still__glass" d={`${BODY}Z`} />
      <ellipse className="bowl-still__rim-back" cx="32" cy={RIM_Y} rx={round(RIM_HALF)} ry="2.4" />
      {BALLS.map(({ x, y }) => (
        <g key={`${x},${y}`} className="bowl-still__ball">
          <circle cx={x} cy={y} r={BALL} />
          <circle className="bowl-still__glint" cx={round(x - BALL * 0.35)} cy={round(y - BALL * 0.35)} r={round(BALL * 0.32)} />
        </g>
      ))}
      <ellipse className="bowl-still__base" cx="32" cy="56.6" rx="9.5" ry="1.5" />
      <path className="bowl-still__wall" d={BODY} />
      <path className="bowl-still__rim" d={`M${round(CENTRE.x - RIM_HALF)} ${RIM_Y}A${round(RIM_HALF)} 2.4 0 0 0 ${round(CENTRE.x + RIM_HALF)} ${RIM_Y}`} />
    </svg>
  )
}
