/** The bowl drawn as an empty outline: decoration for a list with nothing in it yet. No balls and
 * no gold, as gold marks only winners. */
export function BowlOutline({ size = 112 }: { size?: number }) {
  return (
    <svg className="bowl-outline" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M22 15.5Q22 18.6 18 20.4A21 21 0 1 0 46 20.4Q42 18.6 42 15.5" />
      <path d="M23 60.5h18" />
    </svg>
  )
}
