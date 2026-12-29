/** The ID the server gives entry ``n`` of ``count`` when the list has none: ``GB-0001``…,
 * zero-padded to the list size, at least four digits (``parsing.assign_ids``). */
export function autoId(n: number, count: number): string {
  return `GB-${String(n).padStart(Math.max(4, String(count).length), '0')}`
}

/** "GB-0001 to GB-0086", or the one ID of a one-entry list. */
export const idRange = (first: string, last: string) => (first === last ? first : `${first} to ${last}`)

export const autoIdRange = (count: number) => idRange(autoId(1, count), autoId(count, count))

/** The list an import made, as far as its answer tells: its size, and its IDs when the server
 * numbered the rows itself. */
export function importedList({ count, auto_ids }: { count: number; auto_ids: boolean }) {
  return auto_ids && count > 0
    ? { total: count, first: autoId(1, count), last: autoId(count, count) }
    : { total: count, first: null, last: null }
}

const PERSONAL_HEADER = /name|e-?mail|phone|mobile|\btel\b|address|birth/i
const EMAIL = /\S+@\S+/
// International (+63 917 …), or written with separators: US style (555-123-4567) or a Philippine
// local mobile (0917-123-4567). A bare run of digits is more likely a ticket number.
const PHONE = /^(\+\d[\d\s().-]{6,}|\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{3,4}|0\d{3}[\s.-]\d{3}[\s.-]\d{4})$/

/** Whether a column looks like it holds people's names, emails or phone numbers, from its header
 * or the values shown: a public ID like that would publish them. */
export function looksPersonal(header: string, values: string[]): boolean {
  if (PERSONAL_HEADER.test(header)) return true
  return values.some((value) => EMAIL.test(value) || PHONE.test(value.trim()))
}
