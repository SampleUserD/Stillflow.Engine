import { insert_roots } from './dom.ops'
import type { CompiledInstance } from './list-adapters'

const comp_states = new WeakMap<Node, CompiledInstance>()

export function __mount_component<P>(
  anchor: Node,
  factory: (props: P) => CompiledInstance,
  props: P
): Node | Node[] {
  const instruction = factory(props)

  comp_states.set(anchor, instruction)

  if (anchor.parentNode !== null) {
    insert_roots(anchor.parentNode, instruction.root, anchor);
  }

  return instruction.root
}

export function __patch_component<P>(anchor: Node, dirty: number, props: P): void {
  comp_states.get(anchor)?.patch(dirty, props);
}
