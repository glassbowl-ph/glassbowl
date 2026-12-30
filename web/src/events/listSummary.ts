import { listEntries } from '../api'

/** How many entries an event has and its first and last IDs. */
export type ListSummary = { total: number; first: string | null; last: string | null }

export async function fetchListSummary(eventId: string): Promise<ListSummary> {
  const head = await listEntries(eventId, { limit: 1 })
  const first = head.entries[0]?.id ?? null
  const last =
    head.total > 1 ? ((await listEntries(eventId, { offset: head.total - 1, limit: 1 })).entries[0]?.id ?? null) : first
  return { total: head.total, first, last }
}
