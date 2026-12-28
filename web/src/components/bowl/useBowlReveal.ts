import { type RefCallback, useCallback, useState } from 'react'

export type BowlReveal = {
  /** How many winners have landed in this draw. */
  landed: number
  /** Pass to `<Bowl onLanded>`. */
  onLanded: (index: number) => void
  /** Pass to winner `index`'s WinnerBall, so the lift can find it. */
  refFor: (index: number) => RefCallback<Element>
  /** Pass to `<Bowl targetOf>`. */
  targetOf: (index: number) => Element | null
}

/** Ties a bowl's lifts to their DOM targets: a ref per winner, and the count landed so far,
 * back to 0 when `drawKey` changes. */
export function useBowlReveal(drawKey: string): BowlReveal {
  const [progress, setProgress] = useState({ drawKey, landed: 0 })
  const [targets] = useState(() => new Map<number, Element>())
  const [refs] = useState(() => new Map<number, RefCallback<Element>>())

  const onLanded = useCallback(
    (index: number) =>
      setProgress((current) => {
        const landed = current.drawKey === drawKey ? current.landed : 0
        return { drawKey, landed: Math.max(landed, index + 1) }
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

  return { landed: progress.drawKey === drawKey ? progress.landed : 0, onLanded, refFor, targetOf }
}
