export type DynamicFactory = (
  parent: Element,
  before?: Node | null
) => { (dirty?: number): void; unmount?: () => void }

export interface DynExclState {
  readonly p: Element
  f: DynamicFactory | null
  u: ReturnType<DynamicFactory> | null
  unmount(): void
}

export interface DynState {
  readonly p: Element
  readonly b: Node | null
  prv: Node | null
  f: DynamicFactory | null
  u: ReturnType<DynamicFactory> | null
  unmount(): void
}

export function __mount_dyn_excl(parent: Element, val: DynamicFactory | null | undefined): DynExclState {
  const u = typeof val === 'function' ? val(parent) : null

  return {
    p: parent,
    f: val ?? null,
    u,
    unmount() { this.u?.unmount?.() }
  }
}

export function __patch_dyn_excl(
  state: DynExclState,
  val: DynamicFactory | null | undefined,
  dirty = 0x7fffffff
): void {
  const next = val ?? null

  if (next === state.f) {
    state.u?.(dirty)
    return
  }

  state.u?.unmount?.()
  state.p.textContent = ''
  state.f = next
  state.u = typeof next === 'function' ? next(state.p) : null
}

export function __mount_dyn(
  parent: Element,
  before: Node | null,
  val: DynamicFactory | null | undefined
): DynState {
  const prv = before ? before.previousSibling : parent.lastChild
  const u = typeof val === 'function' ? val(parent, before) : null

  return {
    p: parent,
    b: before,
    prv,
    f: val ?? null,
    u,
    unmount() { this.u?.unmount?.() }
  }
}

export function __patch_dyn(
  state: DynState,
  val: DynamicFactory | null | undefined,
  dirty = 0x7fffffff
): void {
  const next = val ?? null

  if (next === state.f) {
    state.u?.(dirty)
    return
  }

  state.u?.unmount?.()

  for (let c = state.prv ? state.prv.nextSibling : state.p.firstChild; c && c !== state.b;) {
    const nxt = c.nextSibling
    state.p.removeChild(c)
    c = nxt
  }

  state.prv = state.b ? state.b.previousSibling : state.p.lastChild
  state.f = next
  state.u = typeof next === 'function' ? next(state.p, state.b) : null
}
