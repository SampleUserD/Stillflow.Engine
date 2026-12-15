export type EntryPoint = (root: HTMLElement) => () => void

export function $(_: any): EntryPoint {
  return () => () => { }
}

export const $parent: Element = {} as Element

export const $it: any = {}

export const $index: number = 0

export const $self: () => void = () => { }