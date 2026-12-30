import type { ComponentProps } from 'react'

/** A page's one ``<main>``: the skip link's target (``#main``), focusable from script only
 * (``tabIndex={-1}``), so the skip link can move focus there without adding a stop to the Tab order. */
export function PageMain(props: Omit<ComponentProps<'main'>, 'id' | 'tabIndex'>) {
  return <main id="main" tabIndex={-1} {...props} />
}
