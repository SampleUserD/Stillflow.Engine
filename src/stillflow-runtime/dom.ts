export type EntryPoint<V> = (root: HTMLElement) => () => void

export function $<V>(_: any): EntryPoint<V> {
  return () => () => { }
}

export const $parent: Element = {} as Element

export const $it: any = {}

export const $index: number = 0