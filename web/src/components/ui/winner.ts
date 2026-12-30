/** A winner as the draw pieces show it: the entry ID, and its label when there is one. */
export type Winner = { id: string; label?: string }

/** The winner's name: its label, when it's set and isn't just the ID again; otherwise ``null``. */
export const nameOf = (winner: Winner): string | null => (winner.label && winner.label !== winner.id ? winner.label : null)
