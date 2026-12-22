/** Where the public pages send people who want to check the method for themselves: the repo is
 * public, and drand is named as the source of the random number. */
const REPO = 'https://github.com/glassbowl-ph/glassbowl'

export const SOURCES = {
  repo: REPO,
  spec: `${REPO}/blob/main/spec/glassbowl-draw-v1.md`,
  engine: `${REPO}/tree/main/crates/glassbowl-core`,
  checker: `${REPO}/tree/main/crates/glassbowl-verify`,
  vectors: `${REPO}/tree/main/vectors`,
  drand: 'https://drand.love',
} as const
