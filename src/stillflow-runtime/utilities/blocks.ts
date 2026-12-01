import type { FlushableCollection } from '@/stillflow-collection/flushable';

export interface CompiledInstance {
  readonly root: Node | Node[];
  readonly patch: (dirty: number, next_item?: any) => void;
}

export type ItemFactory<T> = (item: T, index: number) => CompiledInstance;
export type BranchSpec = readonly [cond: (() => unknown) | null, factory: () => CompiledInstance];

const list_states = new WeakMap<Node, CompiledInstance[]>();
const if_states = new WeakMap<Node, { active: number; inst: CompiledInstance | null }>();

const first_node = (root: Node | Node[]): Node => (Array.isArray(root) ? root[0] : root);

function insert_roots(parent: Node, root: Node | Node[], before: Node | null): void {
  if (Array.isArray(root)) {
    { }
    for (let i = 0; i < root.length; i++) parent.insertBefore(root[i], before);
  } else {
    parent.insertBefore(root, before);
  }
}

function remove_roots(parent: Node, root: Node | Node[]): void {
  if (Array.isArray(root)) {
    for (let i = 0; i < root.length; i++) parent.removeChild(root[i]);
  } else {
    parent.removeChild(root);
  }
}

function clear_container(parent: Element, insts: CompiledInstance[], exclusive: boolean): void {
  if (insts.length === 0) return;
  if (exclusive) {
    parent.textContent = '';
  } else {
    for (let i = 0; i < insts.length; i++) remove_roots(parent, insts[i].root);
  }
  insts.length = 0;
}

/**
 * Единое ядро <for> поверх FlushableCollection<T> (0 аллокаций)
 */
function sync_for<T>(
  state_key: Node,
  parent: Element,
  before: Node | null,
  exclusive: boolean,
  source: FlushableCollection<T>,
  factory: ItemFactory<T>
): void {
  let insts = list_states.get(state_key);
  const is_initial = !insts;
  if (!insts) {
    insts = [];
    list_states.set(state_key, insts);
  }

  const delta = source.flush();

  // 1. Первичное монтирование или полная замена (deserialize)
  if (is_initial || delta.replaces) {
    clear_container(parent, insts, exclusive);
    const len = source.size;
    for (let i = 0; i < len; i++) {
      const inst = factory(source.at(i), i);
      insts.push(inst);
      insert_roots(parent, inst.root, before);
    }
    return;
  }

  // 2. Полная очистка (clear)
  if (delta.clears) {
    clear_container(parent, insts, exclusive);
    return;
  }

  // 3. Точечные удаления (drop / remove)
  if (delta.removes.size > 0) {
    for (const idx of delta.removes) {
      const inst = insts[idx];
      if (inst) {
        remove_roots(parent, inst.root);
        (insts as any)[idx] = null;
      }
    }
    let write = 0;
    for (let read = 0; read < insts.length; read++) {
      if (insts[read] !== null) insts[write++] = insts[read];
    }
    insts.length = write;
  }

  // 4. Перестановки (swap)
  if (delta.swaps.size > 0) {
    for (const [i, j] of delta.swaps) {
      const a = insts[i];
      const b = insts[j];
      if (a && b && i !== j) {
        const node_a = first_node(a.root);
        const node_b = first_node(b.root);
        const after_a = node_a.nextSibling;
        if (after_a === node_b) {
          insert_roots(parent, b.root, node_a);
        } else {
          insert_roots(parent, a.root, node_b);
          insert_roots(parent, b.root, after_a);
        }
        insts[i] = b;
        insts[j] = a;
      }
    }
  }

  // 5. Точечные обновления строк (set / mutate / touch)
  for (let k = 0; k < delta.update_ids.length; k++) {
    const idx = delta.update_ids[k];
    insts[idx]?.patch(0x7fffffff, delta.update_items[k]);
  }

  // 6. Добавления в хвост (add / attach)
  if (delta.addes > 0) {
    const len = source.size;
    for (let i = len - delta.addes; i < len; i++) {
      const inst = factory(source.at(i), i);
      insts.push(inst);
      insert_roots(parent, inst.root, before);
    }
  }
}

export const __mount_for_exclusive = <T>(el: Element, src: FlushableCollection<T>, fn: ItemFactory<T>) =>
  sync_for(el, el, null, true, src, fn);
export const __patch_for_exclusive = __mount_for_exclusive;

export const __mount_for_anchored = <T>(anchor: Node, src: FlushableCollection<T>, fn: ItemFactory<T>) =>
  sync_for(anchor, anchor.parentNode as Element, anchor, false, src, fn);
export const __patch_for_anchored = __mount_for_anchored;

/**
 * Единое ядро условного рендеринга <if>/<elif>/<else>
 */
function sync_if(key: Node, parent: Element, before: Node | null, branches: readonly BranchSpec[]): void {
  let state = if_states.get(key);
  if (!state) {
    state = { active: -1, inst: null };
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

  if (matched === state.active) {
    state.inst?.patch(0x7fffffff);
    return;
  }

  if (state.inst) {
    remove_roots(parent, state.inst.root);
    state.inst = null;
  }

  state.active = matched;
  if (matched !== -1) {
    const inst = branches[matched][1]();
    state.inst = inst;
    insert_roots(parent, inst.root, before);
  }
}

export const __mount_if_exclusive = (el: Element, branches: readonly BranchSpec[]) =>
  sync_if(el, el, null, branches);
export const __patch_if_exclusive = __mount_if_exclusive;

export const __mount_if_anchored = (anchor: Node, branches: readonly BranchSpec[]) =>
  sync_if(anchor, anchor.parentNode as Element, anchor, branches);
export const __patch_if_anchored = __mount_if_anchored;
