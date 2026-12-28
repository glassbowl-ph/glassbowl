import type { ReactNode } from 'react'

/** One titled block of a /design section. */
export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="preview__group">
      <h2 className="label muted">{title}</h2>
      {children}
    </div>
  )
}
