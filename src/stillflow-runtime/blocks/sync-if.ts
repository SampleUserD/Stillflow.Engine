export type PatchFn = ((dirty: number) => void) & {
  unmount?: () => void;
};
export type BranchRenderFn = (parent: Element, before: Node | null) => PatchFn;
export type BranchSpec = readonly [cond: (() => unknown) | null, render: BranchRenderFn];

interface IfState {
  active: number;
  patch: PatchFn | null;
  prev_sibling: Node | null;
}

const if_states = new WeakMap<Node, IfState>();

function clear_branch_nodes(parent: Element, prev_sibling: Node | null, before: Node | null): void {
  let cursor = prev_sibling ? prev_sibling.nextSibling : parent.firstChild;

  while (cursor !== null && cursor !== before) {
    const next = cursor.nextSibling;
    parent.removeChild(cursor);
    cursor = next;
  }
}

function sync_if(
  key: Node,
  parent: Element,
  before: Node | null,
  exclusive: boolean,
  branches: readonly BranchSpec[],
  dirty: number = 0x7fffffff
): void {
  let state = if_states.get(key);

  if (!state) {
    state = { active: -1, patch: null, prev_sibling: null };
    if_states.set(key, state);
  }

  let matched = -1;

  for (let i = 0; i < branches.length; i++) {
    const cond = branches[i][0];

    if (cond === null || cond()) {
      matched = i;
      break;
    }
  }

  // Ветка не сменилась — пробрасываем dirty напрямую в её patch-функцию
  if (matched === state.active) {
    state.patch?.(dirty);
    return;
  }

  // Размонтируем старую ветку
  if (state.active !== -1) {
    if (state.patch?.unmount) {
      state.patch.unmount();
    } else if (exclusive) {
      parent.textContent = '';
    } else {
      clear_branch_nodes(parent, state.prev_sibling, before);
    }

    state.patch = null;
  }

  // Монтируем новую ветку напрямую через ($parent, $before) => patchFn
  state.active = matched;

  if (matched !== -1) {
    state.prev_sibling = exclusive ? null : (before ? before.previousSibling : parent.lastChild);
    state.patch = branches[matched][1](parent, before);
  }
}

export const __mount_if_exclusive = (el: Element, branches: readonly BranchSpec[], dirty = 0x7fffffff): void =>
  sync_if(el, el, null, true, branches, dirty);

export const __patch_if_exclusive = __mount_if_exclusive;

export const __mount_if = (anchor: Node, branches: readonly BranchSpec[], dirty = 0x7fffffff): void =>
  sync_if(anchor, anchor.parentNode as Element, anchor, false, branches, dirty);

export const __patch_if = __mount_if;

export const __unmount_if = (key: Node, exclusive = false): void => {
  const state = if_states.get(key);

  if (!state || state.active === -1) {
    return;
  }

  if (state.patch?.unmount) {
    state.patch.unmount();
  } else if (exclusive) {
    (key as Element).textContent = '';
  } else if (key.parentNode) {
    clear_branch_nodes(key.parentNode as Element, state.prev_sibling, key);
  }

  state.active = -1;
  state.patch = null;
  if_states.delete(key);
};
