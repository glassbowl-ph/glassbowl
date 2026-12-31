/** The lines of a paste box that count: non-blank ones. */
export function pastedLines(value: string): string[] {
  return value.split(/\r?\n/).filter((line) => line.trim() !== '')
}
