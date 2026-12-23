import { expect, test } from 'vitest'

import { canonicalZone, todayIn, zoneOptions } from './timeZones'

test('old zone names are offered by their current names, and a saved old name still shows', () => {
  const values = zoneOptions('Asia/Manila').map((option) => option.value)
  expect(canonicalZone('Asia/Calcutta')).toBe('Asia/Kolkata')
  expect(values).toContain('Asia/Kolkata')
  expect(values).toContain('Europe/Kyiv')
  expect(values).not.toContain('Asia/Calcutta')
  expect(values).not.toContain('Europe/Kiev')
  expect(zoneOptions('Asia/Calcutta')[0]).toEqual({ value: 'Asia/Calcutta', label: 'Asia/Calcutta (UTC+5:30)' })
})

test('the offset shown is the one on the event’s date', () => {
  const label = (day: string) => zoneOptions('Europe/London', day).find((o) => o.value === 'Europe/London')?.label
  expect(label('2027-01-15')).toMatch(/^Europe\/London \(UTC(\+0)?\)$/)
  expect(label('2027-07-15')).toBe('Europe/London (UTC+1)')
})

test('today is the date in the event’s time zone', () => {
  const at = new Date('2026-12-23T20:00:00Z')
  expect(todayIn('Asia/Manila', at)).toBe('2026-12-24')
  expect(todayIn('America/New_York', at)).toBe('2026-12-23')
  expect(todayIn(null, at)).toBe('2026-12-23')
})

test('a browser whose time zone data predates a current name keeps the old one', () => {
  const real = Intl.DateTimeFormat
  // An old browser: it throws on Europe/Kyiv, as one with pre-2022 data does.
  const old = function (locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
    if (options?.timeZone === 'Europe/Kyiv') throw new RangeError('Invalid time zone specified: Europe/Kyiv')
    return new real(locales, options)
  } as unknown as typeof Intl.DateTimeFormat
  Intl.DateTimeFormat = old
  try {
    expect(canonicalZone('Europe/Kiev')).toBe('Europe/Kiev')
  } finally {
    Intl.DateTimeFormat = real
  }
  expect(canonicalZone('Europe/Kiev')).toBe('Europe/Kyiv')
})
