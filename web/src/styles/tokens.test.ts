import { expect, test } from 'vitest'

import explainerCss from '../pages/Explainer.css?raw'
import tokensCss from './tokens.css?raw'

/** The token values as written in tokens.css, so the checks below test what ships. */
const TOKENS = new Map(
  [...tokensCss.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map(([, name, value]) => [name, value.trim()]),
)

type Mode = 'light' | 'dark'

/** The top-level arguments of ``fn(a, b)``, keeping nested parentheses together. */
function args(value: string): string[] {
  const inner = value.slice(value.indexOf('(') + 1, value.lastIndexOf(')'))
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === '(') depth++
    else if (inner[i] === ')') depth--
    else if (inner[i] === ',' && depth === 0) {
      parts.push(inner.slice(start, i).trim())
      start = i + 1
    }
  }
  return [...parts, inner.slice(start).trim()]
}

/** A token's colour in a theme, as #rrggbb. */
function resolve(value: string, mode: Mode): string {
  if (value.startsWith('light-dark(')) {
    const [light, dark] = args(value)
    return resolve(mode === 'light' ? light : dark, mode)
  }
  const ref = /^var\((--[\w-]+)\)$/.exec(value)
  if (ref) {
    const next = TOKENS.get(ref[1])
    if (next === undefined) throw new Error(`no token ${ref[1]}`)
    return resolve(next, mode)
  }
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase()
  throw new Error(`not a plain colour: ${value}`)
}

const color = (name: string, mode: Mode) => resolve(`var(--${name})`, mode)

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const BODY = 4.5 // WCAG AA, normal text
const LARGE = 3 // WCAG AA, large text (24 px, or 18.7 px bold) and non-text UI (1.4.11)

/** Every text/background pair the components use, with the contrast it needs. Disabled
 * controls are exempt in WCAG and left out, and so is a raised card's edge, which only decorates
 * (inputs keep their own --bg fill, so their border is held against --bg). A new colour pairing in the CSS goes here too. */
const PAIRS: [fg: string, bg: string, min: number, where: string][] = [
  ['text', 'bg', BODY, 'body text'],
  ['text', 'surface', BODY, 'text on the top bar and proof strip'],
  ['text', 'card', BODY, 'card text'],
  ['muted', 'bg', BODY, 'secondary text'],
  ['muted', 'bg', BODY, 'how it works: the dimmed title of a step not being shown'],
  ['muted', 'surface', BODY, 'free, neutral and redraw badges, muted on surface'],
  ['muted', 'card', BODY, 'chip key'],
  ['primary', 'bg', BODY, 'links, secondary and ghost buttons'],
  ['primary', 'card', BODY, 'proof and chip values'],
  ['primary', 'primary-tint', BODY, 'live, locked and Event Pass badges, ghost hover, avatar'],
  ['on-primary', 'primary', BODY, 'primary button'],
  ['on-primary', 'primary-hover', BODY, 'primary button, hovered'],
  ['on-primary', 'primary-pressed', BODY, 'primary button, pressed'],
  ['on-accent', 'accent', BODY, 'winner card'],
  ['on-void', 'void', BODY, 'danger button'],
  ['void', 'bg', BODY, 'error messages'],
  ['void', 'void-tint', BODY, 'void badge'],
  ['verified', 'verified-tint', BODY, 'verified and drawn badges'],
  ['pending', 'pending-tint', BODY, 'pending badge, countdown detail'],
  ['text', 'pending-tint', BODY, 'countdown time'],
  ['info', 'info-tint', BODY, 'info notes on the public record and event page'],
  ['text', 'info-tint', BODY, 'info callouts'],
  ['text', 'verified-tint', BODY, 'success callouts'],
  ['on-void', 'danger-hover', BODY, 'danger button, hovered'],
  ['border-strong', 'bg', LARGE, 'input and segmented borders'],
  ['focus-ring', 'bg', LARGE, 'focus ring'],
  ['text', 'surface-raised', BODY, 'dialogs, and cards on a surface band'],
  ['muted', 'surface-raised', BODY, 'secondary text in dialogs and raised cards'],
  ['primary', 'surface-raised', BODY, 'links and buttons in dialogs'],
  ['pending', 'bg', BODY, 'a pre-draw check that needs attention'],
  ['pending', 'card', BODY, 'a pre-draw check that needs attention, in its card'],
  ['primary', 'surface', BODY, 'the selected round in the sidebar, the theme toggle'],
  ['muted', 'primary-tint', BODY, 'the selected round in the sidebar'],
  ['text', 'primary-tint', BODY, 'the proof band on the home page'],
  ['text', 'track', BODY, 'segmented control options'],
  ['text', 'well', BODY, 'the presenter note in the batch result'],
  ['faint', 'bg', BODY, 'tertiary text'],
  ['faint', 'card', BODY, 'tertiary text in a card'],
  ['faint', 'band', BODY, 'tertiary text on a marketing band'],
  ['faint', 'surface', BODY, 'tertiary text on a surface'],
  ['aside', 'aside-tint', BODY, 'a batch set aside, its badge'],
  ['text', 'band', BODY, 'text on a marketing band'],
  ['muted', 'band', BODY, 'secondary text on a marketing band'],
  ['primary', 'band', BODY, 'links and buttons on a marketing band'],
]

/** The presenter is dark by default, with a light option for a bright room (gold text on white
 * is unreadable, so there each winner sits on a gold tile). Its type scales with the screen and
 * can be small on a small one, so it's held to the body-text bar. */
const PROJECTOR_PAIRS: [mode: Mode, fg: string, bg: string, min: number, where: string][] = [
  ['dark', 'accent', 'bg', BODY, 'winner IDs'],
  ['light', 'on-accent', 'winner-tile', BODY, 'winner IDs and labels on their tiles'],
  ...(['light', 'dark'] as const).flatMap((mode): [Mode, string, string, number, string][] => [
    [mode, 'text', 'bg', BODY, 'winner labels, headings'],
    [mode, 'muted', 'bg', BODY, 'eyebrow'],
    [mode, 'verified', 'surface', BODY, 'proof strip claim'],
    [mode, 'primary', 'surface', BODY, 'proof strip link'],
    [mode, 'primary', 'primary-tint', BODY, 'live badge'],
    [mode, 'primary', 'bg', BODY, 'live badge, the caption’s random number'],
    [mode, 'text', 'projector-glow', BODY, 'the caption, over the stage’s light'],
    [mode, 'muted', 'projector-glow', BODY, 'the bowl count, over the stage’s light'],
    [mode, 'faint', 'projector-glow', BODY, 'the fingerprint, over the stage’s light'],
    [mode, 'aside', 'bg', BODY, 'a batch set aside'],
    [mode, 'qr-module', 'qr-bg', BODY, 'the QR card’s title'],
    [mode, 'qr-muted', 'qr-bg', BODY, 'the QR card’s address'],
    [mode, 'muted', 'surface', BODY, 'a label on a card'],
    [mode, 'text', 'surface-raised', BODY, 'control bar and confirm card'],
    [mode, 'muted', 'surface-raised', BODY, 'control bar position, confirm card lines'],
    [mode, 'on-primary', 'primary', BODY, 'control bar’s next step, Draw now'],
    // The bar's and card's edge, against the stage behind them.
    [mode, 'muted', 'bg', LARGE, 'control bar edge on the stage'],
  ]),
]

const cases = (['light', 'dark'] as const).flatMap((mode) =>
  PAIRS.map(([fg, bg, min, where]) => ({ mode, fg, bg, min, where })),
)

test.each(cases)('$mode: $fg on $bg passes ($where)', ({ mode, fg, bg, min }) => {
  expect(contrast(color(fg, mode), color(bg, mode))).toBeGreaterThanOrEqual(min)
})

test.each(PROJECTOR_PAIRS.map(([mode, fg, bg, min, where]) => ({ mode, fg, bg, min, where })))(
  'projector, $mode: $fg on $bg passes ($where)',
  ({ mode, fg, bg, min }) => {
    expect(contrast(color(fg, mode), color(bg, mode))).toBeGreaterThanOrEqual(min)
  },
)

test('how it works dims a step’s title with --muted, the colour its pair above holds to AA', () => {
  const rule = /\.story-step:not\(\[aria-current='step'\]\) \.story-step__title \{([^}]*)\}/.exec(explainerCss)
  expect(rule?.[1]).toMatch(/color: var\(--muted\);/)
})

test('dark pending is orange, never winner gold', () => {
  expect(color('pending', 'dark')).toBe('#ffa95c')
  expect(color('pending', 'dark')).not.toBe(color('accent', 'dark'))
})

test('the contrast check agrees with known values', () => {
  expect(contrast('#ffffff', '#000000')).toBeCloseTo(21)
  expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 2)
})
