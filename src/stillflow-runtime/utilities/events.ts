const delegated_events = new Set<string>()

export function __delegate(el: Element, event_name: string, handler: any): void {
  (el as any)[`__sf_${event_name}`] = handler

  if (!delegated_events.has(event_name)) {
    delegated_events.add(event_name)
    document.addEventListener(event_name, (e) => {
      let target = e.target as any

      const key = `__sf_${event_name}`

      console.log(key, target)

      while (target && target !== document) {
        const h = target[key]

        if (h) {
          Array.isArray(h) ? h[0](e, h[1]) : h(e)

          if (e.cancelBubble) {
            return
          }
        }

        target = target.parentNode
      }
    });
  }
}
