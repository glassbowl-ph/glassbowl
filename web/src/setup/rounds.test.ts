import { expect, test } from 'vitest'

import { oversizedRounds, oversizedWords } from './rounds'

const round = (number: number, winners: number, prior_winners: 'EXCLUDE' | 'INCLUDE' = 'EXCLUDE') => ({ number, winners, prior_winners })

test('a round may have as many winners as the list has entries', () => {
  expect(oversizedRounds(10, [round(1, 10)])).toEqual([])
})

test('a round that lets earlier winners win again draws from the whole list', () => {
  expect(oversizedRounds(10, [round(1, 8), round(2, 10, 'INCLUDE'), round(3, 11, 'INCLUDE')])).toEqual([
    { number: 3, winners: 11, maximum: 10, earlierWinners: 0 },
  ])
})

test('a round that leaves earlier winners out loses every earlier round’s, in round order', () => {
  expect(oversizedRounds(10, [round(3, 3), round(2, 4, 'INCLUDE'), round(1, 4)])).toEqual([
    { number: 3, winners: 3, maximum: 2, earlierWinners: 8 },
  ])
})

test('the words are the server’s', () => {
  expect(oversizedWords({ number: 2, winners: 8, maximum: 5, earlierWinners: 0 })).toBe(
    'Round 2 asks for 8 winners, but the list has 5 entries.',
  )
  expect(oversizedWords({ number: 3, winners: 5, maximum: 2, earlierWinners: 8 })).toBe(
    'Round 3 asks for 5 winners, but only 2 entries are left once earlier rounds’ 8 winners are left out.',
  )
  expect(oversizedWords({ number: 2, winners: 1, maximum: 0, earlierWinners: 10 })).toBe(
    'Round 2 asks for 1 winner, but no entries are left once earlier rounds’ 10 winners are left out.',
  )
})
