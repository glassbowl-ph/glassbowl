import { type RefCallback, useCallback, useState } from 'react'

export type BowlReveal = {
  /** How many lifts have landed in this draw. */
  landed: number
  /** The entry IDs landed in this draw. */
  landedIds: ReadonlySet<string>
  /** Pass to `<Bowl onLanded>`. */
  onLanded: (index: number, id: string) => void
  /** Pass to winner `index`'s WinnerBall, so the lift can find it. */
  refFor: (index: number) => RefCallback<Element>
  /** Pass to `<Bowl targetOf>`. */
  targetOf: (index: number) => Element | null
}

const NONE: ReadonlySet<string> = new Set()

/** Ties a bowl's lifts to their DOM targets: a ref per winner, and the IDs landed so far, none
 * again when `drawKey` changes. */
export function useBowlReveal(drawKey: string): BowlReveal {
  const [progress, setProgress] = useState<{ drawKey: string; ids: ReadonlySet<string> }>({ drawKey, ids: NONE })
  const [targets] = useState(() => new Map<number, Element>())
  const [refs] = useState(() => new Map<number, RefCallback<Element>>())

  const onLanded = useCallback(
    (_index: number, id: string) =>
      setProgress((current) => {
        const ids = current.drawKey === drawKey ? current.ids : NONE
        return ids.has(id) ? current : { drawKey, ids: new Set(ids).add(id) }
      }),
    [drawKey],
  )

  const refFor = useCallback(
    (index: number) => {
      let ref = refs.get(index)
      if (!ref) {
        ref = (element) => {
          if (element) targets.set(index, element)
          else targets.delete(index)
        }
        refs.set(index, ref)
      }
      return ref
    },
    [refs, targets],
  )

  const targetOf = useCallback((index: number) => targets.get(index) ?? null, [targets])

  const landedIds = progress.drawKey === drawKey ? progress.ids : NONE
  return { landed: landedIds.size, landedIds, onLanded, refFor, targetOf }
}
