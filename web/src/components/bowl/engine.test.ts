import { describe, expect, test } from 'vitest'

import {
  ballCount,
  bowlScale,
  type BowlState,
  createBowl,
  FISHBOWL,
  GLASS_THICKNESS,
  isInsideGlass,
  fitView,
  flightPoint,
  isAtRest,
  liftProgress,
  liftWinners,
  MAX_BALLS,
  removeLanded,
  startShake,
  step,
  STEP_SECONDS,
  stopShake,
  toView,
  type Vec,
} from './engine'

/** How far a point is from the outline: the nearest of its segments. */
function distanceToOutline(point: Vec): number {
  const outline = FISHBOWL.outline
  let nearest = Infinity
  for (let i = 0; i < outline.length - 1; i++) {
    const a = outline[i]
    const b = outline[i + 1]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
    nearest = Math.min(nearest, Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t)))
  }
  return nearest
}

/** Ray casting over the outline: independent of the engine's own inside test. */
function isInsideOutline(point: Vec): boolean {
  const outline = FISHBOWL.outline
  let inside = false
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i]
    const b = outline[j]
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

const positions = (state: BowlState) => state.balls.map(({ x, y }) => [x, y])

function steps(state: BowlState, count: number): void {
  for (let i = 0; i < count; i++) step(state)
}

const lifted = (state: BowlState) =>
  state.balls.filter((ball) => ball.lift).sort((a, b) => a.lift!.order - b.lift!.order)

describe('a bowl', () => {
  test('is the same pile for the same seed, when created and after shaking', () => {
    const one = createBowl(200, { size: 'stage', seed: 7 })
    const two = createBowl(200, { size: 'stage', seed: 7 })
    expect(positions(one)).toEqual(positions(two))

    startShake(one)
    startShake(two)
    steps(one, 600)
    steps(two, 600)
    expect(positions(one)).toEqual(positions(two))
  })

  test('is a different pile for a different seed', () => {
    expect(positions(createBowl(50, { size: 'panel', seed: 1 }))).not.toEqual(
      positions(createBowl(50, { size: 'panel', seed: 2 })),
    )
  })

  test('draws the real count up to its size’s cap', () => {
    expect(ballCount(0, 'stage')).toBe(0)
    expect(ballCount(42, 'stage')).toBe(42)
    expect(ballCount(3000, 'stage')).toBe(MAX_BALLS)
    expect(ballCount(3000, 'panel')).toBe(120)
    expect(ballCount(3000, 'mark')).toBe(40)
    expect(createBowl(3000, { size: 'stage', seed: 1 }).balls).toHaveLength(MAX_BALLS)
    expect(createBowl(0, { size: 'stage', seed: 1 }).balls).toHaveLength(0)
  })

  test('refuses a negative or fractional number of entries', () => {
    expect(() => createBowl(-1, { size: 'stage', seed: 1 })).toThrow(RangeError)
    expect(() => createBowl(1.5, { size: 'stage', seed: 1 })).toThrow(RangeError)
  })

  test('keeps every ball inside the glass while shaking', () => {
    const state = createBowl(3000, { size: 'stage', seed: 11 })
    startShake(state)
    for (let i = 0; i < 1200; i++) {
      step(state)
      if (i % 100 === 99) expect(state.balls.filter((ball) => !isInsideOutline(ball))).toEqual([])
    }
  })

  test('keeps every ball clear of the glass wall as drawn, not just its outline', () => {
    // render.ts strokes the wall from the outline in to GLASS_THICKNESS, so a ball touching the
    // outline itself would sit over the glass.
    const tolerance = 1
    const crossing = (state: BowlState) =>
      state.balls.filter((ball) => distanceToOutline(ball) < state.radius + GLASS_THICKNESS - tolerance)
    for (const [entries, seed] of [[3000, 11], [409, 31], [40, 2]]) {
      const state = createBowl(entries, { size: 'stage', seed })
      expect(crossing(state)).toEqual([])
      startShake(state)
      for (let i = 0; i < 600; i++) {
        step(state)
        if (i % 100 === 99) expect(crossing(state)).toEqual([])
      }
    }
  })

  test('starts at rest, shakes until told to stop, then settles within 2.2 s', () => {
    const state = createBowl(160, { size: 'stage', seed: 3 })
    expect(isAtRest(state)).toBe(true)
    startShake(state)
    steps(state, 600)
    expect(isAtRest(state)).toBe(false)
    expect(state.motion).toBe('shake')

    stopShake(state)
    const limit = Math.ceil(2.2 / STEP_SECONDS)
    let taken = 0
    while (!isAtRest(state) && taken < limit + 1) {
      step(state)
      taken++
    }
    expect(isAtRest(state)).toBe(true)
    expect(taken).toBeLessThanOrEqual(limit)
    expect(state.tilt).toEqual({ x: 0, y: 0, angle: 0 })
  })
})

describe('lifting winners', () => {
  const plan = { count: 5, stagger: 0.45, duration: 1.15, seed: 9 }

  test('lifts exactly the count, in the given order, each one stagger after the last', () => {
    const state = createBowl(100, { size: 'stage', seed: 4 })
    steps(state, 30)
    const returned = liftWinners(state, plan)
    const lifts = lifted(state).map((ball) => ball.lift!)
    expect(returned).toEqual(lifts)
    expect(lifts.map((lift) => lift.order)).toEqual([0, 1, 2, 3, 4])
    lifts.forEach((lift, i) => expect(lift.startsAt - state.time).toBeCloseTo(i * plan.stagger, 9))
  })

  test('starts the first lift at once on a new bowl', () => {
    const state = createBowl(100, { size: 'stage', seed: 4 })
    liftWinners(state, plan)
    expect(lifted(state).map((ball) => ball.lift!.startsAt)).toEqual([0, 0.45, 0.9, 1.35, 1.8].map((t) => expect.closeTo(t, 9)))
  })

  test('picks the same balls for the same seed', () => {
    const pick = () => {
      const state = createBowl(100, { size: 'stage', seed: 4 })
      liftWinners(state, plan)
      return lifted(state).map((ball) => ball.lift!.from)
    }
    expect(pick()).toEqual(pick())
  })

  test('lifts no more balls than the bowl holds', () => {
    const state = createBowl(3, { size: 'stage', seed: 4 })
    liftWinners(state, plan)
    expect(lifted(state)).toHaveLength(3)
  })

  test('drops landed winners from the pool for good, and only those', () => {
    const state = createBowl(100, { size: 'stage', seed: 4 })
    liftWinners(state, plan)
    removeLanded(state, plan.duration + plan.stagger)
    expect(state.balls).toHaveLength(98)
    removeLanded(state, Infinity)
    expect(state.balls).toHaveLength(95)
    expect(state.balls.every((ball) => ball.lift === null)).toBe(true)
  })

  test('flies from 0 before it starts to 1 once landed, eased between', () => {
    const lift = { order: 0, startsAt: 1, duration: 1, from: { x: 0, y: 0 } }
    expect(liftProgress(lift, 0.5)).toBe(0)
    expect(liftProgress(lift, 1.5)).toBeGreaterThan(0.5)
    expect(liftProgress(lift, 2)).toBe(1)
  })

  test('flies from its ball up through the mouth onto its target', () => {
    const from = { x: 900, y: 900 }
    const mouth = { x: 950, y: 420 }
    const to = { x: 100, y: 200 }
    expect(flightPoint(from, mouth, to, 0)).toEqual(from)
    expect(flightPoint(from, mouth, to, 0.45)).toEqual(mouth)
    const end = flightPoint(from, mouth, to, 1)
    expect(end.x).toBeCloseTo(to.x, 9)
    expect(end.y).toBeCloseTo(to.y, 9)
  })

  test('refuses a negative count', () => {
    const state = createBowl(10, { size: 'stage', seed: 4 })
    expect(() => liftWinners(state, { ...plan, count: -1 })).toThrow(RangeError)
  })
})

test('the inside test agrees with the outline', () => {
  const { box } = FISHBOWL
  for (let x = box.x0; x <= box.x1; x += 7) {
    for (let y = box.y0; y <= box.y1; y += 7) {
      const point = { x: x + 0.5, y: y + 0.5 }
      const nearRim = Math.abs(point.y - FISHBOWL.rim) < 1
      if (!nearRim) expect(isInsideGlass(point), `${point.x}, ${point.y}`).toBe(isInsideOutline(point))
    }
  }
})

describe('placing the bowl', () => {
  test.each([
    ['stage', 'idle', 0, 1],
    ['stage', 'waiting', 0, 1],
    ['stage', 'settling', 0, 1],
    ['stage', 'revealing', 3, 0.75],
    ['stage', 'revealing', 4, 0.57],
    ['stage', 'done', 1, 0.75],
    ['stage', 'done', 10, 0.57],
    ['panel', 'revealing', 10, 1],
    ['mark', 'done', 1, 1],
  ] as const)('a %s bowl while %s with %i winners is at scale %f', (size, phase, winners, scale) => {
    expect(bowlScale(size, phase, winners)).toBe(scale)
  })

  test('sits bottom-centred in its box', () => {
    const box = FISHBOWL.box
    const view = fitView({ width: 1000, height: 1000 }, 1)
    const bottomLeft = toView(view, { x: box.x0, y: box.y1 })
    const bottomRight = toView(view, { x: box.x1, y: box.y1 })
    expect(bottomLeft.y).toBeCloseTo(1000, 9)
    expect(bottomLeft.x + bottomRight.x).toBeCloseTo(1000, 9)

    const shrunk = fitView({ width: 1000, height: 1000 }, 0.5)
    expect(shrunk.scale).toBeCloseTo(view.scale / 2, 9)
    expect(toView(shrunk, { x: box.x0, y: box.y1 }).y).toBeCloseTo(1000, 9)
  })
})

test('160 balls step quickly', () => {
  const state = createBowl(MAX_BALLS, { size: 'stage', seed: 5 })
  startShake(state)
  const started = performance.now()
  steps(state, 600)
  expect(performance.now() - started).toBeLessThan(1500)
})
