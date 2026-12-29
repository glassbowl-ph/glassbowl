/** Where "Check a draw" leads, from the nav, the footer and the not-found page. */
export const CHECK_A_DRAW = '/#check-a-draw'

/** The public pages, linked from their nav and footer. */
export const SECTIONS = [
  { label: 'How it works', to: '/how-it-works' },
  { label: 'Pricing', to: '/pricing' },
  { label: 'Check a draw', to: CHECK_A_DRAW },
  { label: 'FAQ', to: '/faq' },
] as const

/** Somewhere else worth trying, from a page that isn't there (the 404, 404.html's order): the
 * sections, checking a draw first. */
export const OTHER_PAGES = [SECTIONS[2], SECTIONS[0], SECTIONS[1], SECTIONS[3]] as const
