export type EntryPoint = (root: HTMLElement) => void

export function $(_: any): (root: HTMLElement) => () => void {
  return () => () => { }
}

export const $parent: Element = {} as Element

export const $it: any = {}

export const $index: number = 0

export const $self: () => void = () => { }

export function $action(strategy: (site: () => void) => void = site => site()) {
  let pending: boolean = false

  return (self: () => void, site: () => void) => {
    if (pending) {
      return
    }

    pending = true

    strategy(() => {
      site()

      self()

      pending = false
    })
  }
}

export function $ref<T extends Element = HTMLElement>(factory: () => T) {
  const element = factory()

  const mount = (parent: Node, before: Node | null = null) => {
    parent.insertBefore(element, before)

    return Object.assign(() => { }, { unmount: () => element.remove() })
  }

  return Object.assign(mount, { current: element })
}