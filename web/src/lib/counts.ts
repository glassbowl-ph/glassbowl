/** A count with thousands separators: "2,450". */
export const formatCount = (n: number) => n.toLocaleString('en-US')

/** The noun for a count, singular for one: "winner", "winners". */
export const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

/** A count and its noun, singular for one: "1 winner", "2,450 entries". */
export const counted = (n: number, one: string, many: string) => `${formatCount(n)} ${plural(n, one, many)}`

/** "1st", "2nd", "3rd", "11th"…: a place in an order. */
export function ordinalNumber(n: number): string {
  const tens = n % 100
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'
  return `${n}${suffix}`
}
