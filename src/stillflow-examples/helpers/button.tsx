export function Button(text: string) {
  return (
    <button type={"button" as const}>{text}</button>
  )
}

export function Span(text: string) {
  return (
    <span>{text}</span>
  )
}