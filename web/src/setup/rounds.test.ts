import { expect, test } from 'vitest'

import { oversizedRounds, oversizedWords } from './rounds'

const round = (number: number, winners: number, prior_winners: 'EXCLUDE' | 'INCLUDE' = 'EXCLUDE') => ({ number, prize: '', winners, prior_winners })
const oversized = (number: number, winners: number, maximum: number, earlierWinners: number, prize = '') => ({ number, prize, winners, maximum, earlierWinners })

test('a round may have as many winners as the list has entries', () => {
  expect(oversizedRounds(10, [round(1, 10)])).toEqual([])
})

test('a round that lets earlier winners win again draws from the whole list', () => {
  expect(oversizedRounds(10, [round(1, 8), round(2, 10, 'INCLUDE'), round(3, 11, 'INCLUDE')])).toEqual([oversized(3, 11, 10, 0)])
})

test('a round that leaves earlier winners out loses every earlier round’s, in round order', () => {
  expect(oversizedRounds(10, [round(3, 3), round(2, 4, 'INCLUDE'), round(1, 4)])).toEqual([oversized(3, 3, 2, 8)])
})

test('the words are the server’s', () => {
  expect(oversizedWords(oversized(2, 8, 5, 0))).toBe('Round 2 asks for 8 winners, but the list has 5 entries.')
  expect(oversizedWords(oversized(3, 5, 2, 8))).toBe(
    'Round 3 asks for 5 winners, but only 2 entries are left once earlier rounds’ 8 winners are left out.',
  )
  expect(oversizedWords(oversized(2, 1, 0, 10))).toBe(
    'Round 2 asks for 1 winner, but no entries are left once earlier rounds’ 10 winners are left out.',
  )
})

test('the words name the round by its prize too, as the lock summary does', () => {
  expect(oversizedWords(oversized(1, 10, 4, 0, 'Grand hamper'))).toBe(
    'Round 1 · Grand hamper asks for 10 winners, but the list has 4 entries.',
  )
})
