import { insert_roots, remove_roots } from './dom.ops';
import type { CompiledInstance } from './list-adapters';

export interface BranchSpec {
  readonly cond: (() => unknown) | null;
  readonly render: () => CompiledInstance;
}

interface IfState {
  active: number
  inst: CompiledInstance | null
}

const if_states = new WeakMap<Node, IfState>();

function sync_if(
  key: Node,
  parent: Element,
  before: Node | null,
  branches: readonly BranchSpec[]
): void {
  let state = if_states.get(key);

  if (!state) {
    state = { active: -1, inst: null };
    if_states.set(key, state);
  }

  let matched = -1;

  for (let i = 0; i < branches.length; i++) {
    const cond = branches[i].cond;
    if (cond === null || cond()) {
      matched = i;
      break;
    }
  }

  // Если активная ветка не изменилась — пробрасываем полный патч в её инстанс
  if (matched === state.active) {
    state.inst?.patch(0x7fffffff);
    return;
  }

  // Размонтируем предыдущую ветку
  if (state.inst !== null) {
    remove_roots(parent, state.inst.root);
    state.inst = null;
  }

  // Монтируем новую совпавшую ветку
  state.active = matched;

  if (matched !== -1) {
    const inst = branches[matched].render();

    state.inst = inst;

    insert_roots(parent, inst.root, before);
  }
}

export const __mount_if = (anchor: Node, branches: readonly BranchSpec[]): void =>
  sync_if(anchor, anchor.parentNode as Element, anchor, branches);

export const __patch_if = __mount_if;
