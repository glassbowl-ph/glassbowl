/** "GB-0001 to GB-0086" that wraps only around "to", never inside an ID. */
export function IdRange({ first, last }: { first: string; last: string }) {
  if (first === last) return <span className="mono nowrap">{first}</span>
  return (
    <span className="mono">
      <span className="nowrap">{first}</span> to <span className="nowrap">{last}</span>
    </span>
  )
}
