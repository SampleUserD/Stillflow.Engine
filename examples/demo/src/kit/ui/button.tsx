export function ActionButton(label: string, onClick: () => void) {
  return (
    <button type={"button" as const} class="sf-btn" onclick={onClick}>
      {label}
    </button>
  )
}