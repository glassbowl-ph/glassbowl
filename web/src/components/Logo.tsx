import { Link } from 'react-router'

import { BALL, BOWL_PATH } from './logoMark'

/** The Glassbowl symbol: the open glass bowl with the gold winning ball lifted out of it. Drawn
 * inline so it takes the theme (Penpot, Brand → Logo: teal on light, bright teal on dark); the
 * favicon, app icons and email logo are generated from ``public/logo.svg`` (``pnpm icons``).
 * At 32 px and up the bowl shows its marbles; smaller, the simple mark. Decorative here: where it
 * stands alone, the page says "Glassbowl" in text. */
export function Symbol({ size = 32, simple = size < 32 }: { size?: number; simple?: boolean }) {
  return (
    <svg className="symbol" width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path className="symbol__glass" d="M4 12C4 21.5 9.25 28 16 28C22.75 28 28 21.5 28 12Z" />
      {!simple && (
        <>
          <g className="symbol__marbles" strokeWidth="1">
            <circle cx="11.25" cy="22.25" r="2.1" />
            <circle cx="16" cy="24" r="2.1" />
            <circle cx="20.75" cy="22" r="2.1" />
          </g>
          <path className="symbol__shine" d="M7 15C7.2 16.75 7.65 18.25 8.4 19.5" strokeWidth="1.25" strokeLinecap="round" />
        </>
      )}
      <path
        className="symbol__bowl"
        d={BOWL_PATH}
        strokeWidth={simple ? 3.25 : 2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle className="symbol__ball" cx={BALL.cx} cy={BALL.cy} r={simple ? 5 : BALL.r} strokeWidth="0.6" />
    </svg>
  )
}

/** Symbol and wordmark, linking to ``to`` (the start page by default). */
export function Lockup({ small = false, to = '/' }: { small?: boolean; to?: string }) {
  return (
    <Link to={to} className={small ? 'lockup lockup--small' : 'lockup'}>
      <Symbol size={small ? 24 : 32} />
      glassbowl
    </Link>
  )
}
