export function Button(text: string) {
  return (
    <button type={"button" as const}>{text}</button>
  )
}