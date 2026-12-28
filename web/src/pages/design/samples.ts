/** Sample data the /design sections share. */

export const FINGERPRINT = '9f3a71c0d2e84b6a1f0c5d7e9b3a2c4d6e8f0a1b3c5d7e9f1a2b4c6d8e0fc21e'

export const WINNERS = [
  { id: 'GB-0042', label: 'Table 4 – Santos family' },
  { id: 'GB-0117', label: 'Volunteer desk' },
  { id: 'GB-0309', label: 'Door prize box' },
]

export const GRID = [
  ['GB-0007', 'Santos family'],
  ['GB-0211', 'Booth 3'],
  ['GB-0390', 'A. Lim'],
  ['GB-0015', 'M. Reyes'],
  ['GB-0128', 'Table 9'],
  ['GB-0402', 'J. Cruz'],
  ['GB-0266', 'Choir'],
  ['GB-0019', 'K. Tan'],
  ['GB-0333', 'Volunteer desk'],
  ['GB-0087', 'R. Bautista'],
].map(([id, label]) => ({ id, label }))
