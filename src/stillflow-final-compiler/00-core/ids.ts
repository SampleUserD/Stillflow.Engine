export type Brand<T, K extends string> = T & { readonly __brand: K }

export type ModuleId = Brand<number, 'module-id'>
export type SymbolId = Brand<number, 'symbol-id'>
export type NodeId = Brand<number, 'node-id'>
export type SlotId = Brand<number, 'slot-id'>

export class IdGenerator {
  private _next = 0

  public allocate<T extends number>(): T {
    return (this._next++) as T
  }

  public get current(): number {
    return this._next
  }
}