import { first_node, insert_roots, remove_roots, swap_dom_nodes } from './dom.ops';

export interface SoaListDriver<T> {
  readonly __soa: true;
  readonly __roots: Node[];
  readonly __masks: Record<string, number>;
  create(item: T, index: number): Node;
  patch(index: number, dirty: number, item: T): void;
  swap(i: number, j: number): void;
  remove(index: number): void;
  clear(): void;
}

export interface CompiledInstance {
  readonly root: Node | Node[];
  readonly patch: (dirty: number, next_item?: unknown) => void;
}

export type ItemFactory<T> = ((item: T, index: number) => CompiledInstance) & {
  readonly __soa?: true;
  readonly __masks?: Record<string, number>;
};

export interface ListStorageAdapter<T> {
  readonly size: number;
  mount_item(target: Node, before: Node | null, item: T, index: number): void;
  append_item(target: Node, before: Node | null, item: T, index: number): void;
  patch_at(index: number, key: string, item: T): void;
  swap_items(parent: Node, i: number, j: number): void;
  remove_indices(parent: Node, removes: ReadonlySet<number>): void;
  clear_all(parent: Element, exclusive: boolean): void;
  patch_all?(dirty: number): void
}

/** Адаптер для SoA-драйвера (0 объектов и 0 замыканий на строку) */
class SoaListAdapter<T> implements ListStorageAdapter<T> {
  constructor(private readonly driver: SoaListDriver<T>) { }

  get size(): number {
    return this.driver.__roots.length;
  }

  mount_item(target: Node, before: Node | null, item: T, index: number): void {
    target.insertBefore(this.driver.create(item, index), before);
  }

  append_item(target: Node, before: Node | null, item: T, index: number): void {
    target.insertBefore(this.driver.create(item, index), before);
  }

  patch_at(index: number, key: string, item: T): void {
    const mask = key ? (this.driver.__masks[key] ?? 0x7fffffff) : 0x7fffffff;
    this.driver.patch(index, mask, item);
  }

  swap_items(parent: Node, i: number, j: number): void {
    if (i === j) return;
    const roots = this.driver.__roots;
    swap_dom_nodes(parent, roots[i], roots[j]);
    this.driver.swap(i, j);
  }

  remove_indices(parent: Node, removes: ReadonlySet<number>): void {
    const sorted = Array.from(removes).sort((a, b) => b - a);
    const roots = this.driver.__roots;
    for (let k = 0; k < sorted.length; k++) {
      const idx = sorted[k];
      parent.removeChild(roots[idx]);
      this.driver.remove(idx);
    }
  }

  clear_all(parent: Element, exclusive: boolean): void {
    const roots = this.driver.__roots;
    if (roots.length === 0) return;
    if (exclusive) {
      parent.textContent = '';
    } else {
      for (let i = 0; i < roots.length; i++) {
        parent.removeChild(roots[i]);
      }
    }
    this.driver.clear();
  }
}

/** Адаптер для AoS-инстансов (для вложенных <if>/<for>, <let> и фрагментов) */
class AosListAdapter<T> implements ListStorageAdapter<T> {
  private readonly insts: CompiledInstance[] = [];
  private readonly masks: Record<string, number>;

  constructor(private readonly factory: ItemFactory<T>) {
    this.masks = factory.__masks ?? {};
  }

  get size(): number {
    return this.insts.length;
  }

  mount_item(target: Node, before: Node | null, item: T, index: number): void {
    const inst = this.factory(item, index);
    this.insts[index] = inst;
    insert_roots(target, inst.root, before);
  }

  append_item(target: Node, before: Node | null, item: T, index: number): void {
    const inst = this.factory(item, index);
    this.insts.push(inst);
    insert_roots(target, inst.root, before);
  }

  patch_at(index: number, key: string, item: T): void {
    const mask = key ? (this.masks[key] ?? 0x7fffffff) : 0x7fffffff;
    this.insts[index]?.patch(mask, item);
  }

  swap_items(parent: Node, i: number, j: number): void {
    if (i === j) return;
    const a = this.insts[i];
    const b = this.insts[j];
    if (!a || !b) return;
    swap_dom_nodes(parent, first_node(a.root), first_node(b.root));
    this.insts[i] = b;
    this.insts[j] = a;
  }

  remove_indices(parent: Node, removes: ReadonlySet<number>): void {
    for (const idx of removes) {
      const inst = this.insts[idx];
      if (inst) {
        remove_roots(parent, inst.root);
        (this.insts as unknown[])[idx] = null;
      }
    }
    let write = 0;
    for (let read = 0; read < this.insts.length; read++) {
      if (this.insts[read] !== null) {
        this.insts[write++] = this.insts[read];
      }
    }
    this.insts.length = write;
  }

  clear_all(parent: Element, exclusive: boolean): void {
    if (this.insts.length === 0) return;
    if (exclusive) {
      parent.textContent = '';
    } else {
      for (let i = 0; i < this.insts.length; i++) {
        remove_roots(parent, this.insts[i].root);
      }
    }
    this.insts.length = 0;
  }

  patch_all(dirty: number): void {
    for (let i = 0; i < this.insts.length; i++) {
      this.insts[i]?.patch(dirty);
    }
  }
}

export function create_list_adapter<T>(factory: ItemFactory<T>): ListStorageAdapter<T> {
  if (factory.__soa) {
    return new SoaListAdapter<T>(factory as unknown as SoaListDriver<T>);
  }
  return new AosListAdapter<T>(factory);
}
