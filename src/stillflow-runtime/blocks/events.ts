const delegated_events = new Set<string>()

export function __delegate(el: Element, event_name: string, handler: any): void {
  const key = `__sf_${event_name}`
    ; (el as any)[key] = handler

  if (!delegated_events.has(event_name)) {
    delegated_events.add(event_name)
    document.addEventListener(event_name, (e) => {
      let target = e.target as any
      const fn_key = `__sf_${event_name}`
      const arg_key = `${fn_key}_argument`

      while (target && target !== document) {
        const h = target[fn_key]

        if (h) {
          arg_key in target ? h(e, target[arg_key]) : h(e)

          if (e.cancelBubble) {
            return
          }
        }

        target = target.parentNode
      }
    })
  }
}

export function __delegate_list(container: Element, event_name: string, prop: string): void {
  const flag = `__sf_bound_${event_name}_${prop}`

  if ((container as any)[flag]) {
    return
  }

  ; (container as any)[flag] = true

  const arg_prop = `${prop}_argument`

  container.addEventListener(event_name, (e: Event) => {
    let cur = e.target as any

    while (cur && cur !== container) {
      const h = cur[prop]

      if (h !== undefined) {
        arg_prop in cur ? h(e, cur[arg_prop]) : h(e)
        return
      }

      cur = cur.parentNode
    }
  })
}
