import { createContext, useContext } from 'react'

import type { EventSummary, ImportSummary, Inspection } from '../api'
import type { ListSummary } from '../events/listSummary'
import type { StepPath } from './steps'
import type { CheckoutReturn } from './useCheckoutReturn'

/** A file chosen on the entries step, kept while its columns are picked: it's only sent to the
 * server for good once the columns are chosen. */
export type Upload = { file: File; inspection: Inspection }

export type Setup = {
  event: EventSummary
  setEvent: (event: EventSummary) => void
  upload: Upload | null
  setUpload: (upload: Upload | null) => void
  /** Whether the last import numbered the entries itself; ``null`` when not known here. */
  autoIds: boolean | null
  /** The list as last heard (its size, and its first and last IDs once known), for the "Your bowl" card. */
  list: ListSummary
  /** Whether ``list`` has its first and last IDs (or the list is empty), so steps can show them. */
  listReady: boolean
  listFailed: boolean
  /** What an import answered: whether the rows were numbered, and the list's new size. */
  recordImport: (summary: Pick<ImportSummary, 'count' | 'auto_ids'>) => void
  /** How many of the first steps are done: what the server holds, or the furthest step opened since, if later. */
  doneThrough: number
  /** A step was opened: the ones before it are done. */
  reach: (step: StepPath) => void
  /** Where an Event Pass payment stands, for every step: one wait, whichever step is open. */
  checkout: CheckoutReturn
  /** The checkout note ``StepPage`` shows (``useCheckoutNote``), and closing it. */
  checkoutNote: CheckoutReturn
  dismissCheckoutNote: () => void
}

export const SetupContext = createContext<Setup | null>(null)

export function useSetup(): Setup {
  const setup = useContext(SetupContext)
  if (!setup) throw new Error('useSetup is for the steps inside SetupLayout')
  return setup
}

/** The list for the steps that show its IDs: ``summary`` is ``null`` until they are known. */
export function useList(): { summary: ListSummary | null; failed: boolean } {
  const { list, listReady, listFailed } = useSetup()
  return { summary: listReady ? list : null, failed: listFailed }
}
