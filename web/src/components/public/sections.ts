/** Where "Check a draw" leads, from the nav, the footer and the not-found page: its own page, for a
 * pasted record link (the home page's check section only shows what a check looks like). */
export const CHECK_A_DRAW = '/check'

/** Where "How it works" leads, from the nav and footer, the record's top bar and the pages that
 * point to it (review m10). */
export const HOW_IT_WORKS = '/how-it-works'

/** Where "FAQ" leads, from the nav and footer, and the app's Help. */
export const FAQ = '/faq'

/** The public pages, linked from their nav and footer. */
export const SECTIONS = [
  { label: 'How it works', to: HOW_IT_WORKS },
  { label: 'Pricing', to: '/pricing' },
  { label: 'Check a draw', to: CHECK_A_DRAW },
  { label: 'FAQ', to: FAQ },
] as const

/** Somewhere else worth trying, from a page that isn't there (the 404, 404.html's order): the
 * sections, checking a draw first. */
export const OTHER_PAGES = [SECTIONS[2], SECTIONS[0], SECTIONS[1], SECTIONS[3]] as const
