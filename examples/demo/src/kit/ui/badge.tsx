export function TypeBadge(isFolder: boolean) {
  return (
    <span class={isFolder ? "badge badge-folder" : "badge badge-file"}>
      {isFolder ? "DIR" : "FILE"}
    </span>
  )
}

export function UnusedWidget() {
  return <div>Это не попадёт в бандл</div>
}