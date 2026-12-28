/** A count with thousands separators: "2,450". */
export const formatCount = (n: number) => n.toLocaleString('en-US')

/** A count and its noun, singular for one: "1 winner", "2,450 entries". */
export const counted = (n: number, one: string, many: string) => `${formatCount(n)} ${n === 1 ? one : many}`
