import { swap_dom_nodes } from './dom.ops';

export type ItemPatchFn<T> = (dirty: number, next_item?: T, next_index?: number) => void;

export type ItemFactory<T> = ((
  parent: Node,
  before: Node | null,
  item: T,
  index: number
) => ItemPatchFn<T>) & {
  readonly __soa?: true;
  readonly __masks?: Record<string, number>;
};

export interface SoaListDriver<T> {
  readonly __soa: true;
  readonly __roots: Node[];
  readonly __masks: Record<string, number>;
  insert(index: number, item: T, key?: number): Node
  create(item: T, index: number): Node;
  patch(index: number, dirty: number, item: T): void;
  patch_range(items: T[], dirty: number, start: number, end: number): void
  swap(i: number, j: number): void;
  remove(index: number): void;
  clear(): void;
}

export interface ListStorageAdapter<T> {
  readonly size: number;
  mount_item(target: Node, before: Node | null, item: T, index: number): void;
  append_item(target: Node, before: Node | null, item: T, index: number): void;
  patch_at(index: number, key: string, item: T): void;
  patch_updates?(ids: readonly number[], keys: readonly string[], items: readonly T[]): void;
  swap_items(parent: Node, i: number, j: number): void;
  insert_item(parent: Element, before: Node | null, index: number, item: T, key: number): void
  remove_indices(parent: Node, removes: ReadonlySet<number>): void;
  clear_all(parent: Element, exclusive: boolean): void;
  patch_all?(dirty: number): void;
}

/** 1. Адаптер для SoA-драйвера (без изменений по скорости, 0 аллокаций на строку) */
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

  insert_item(parent: Element, before: Node | null, index: number, item: T, key: number): void {
    // Берём опорный DOM-узел ДО вызова factory.insert, пока __roots[index] не сдвинулся
    const ref_node = this.driver.__roots[index] ?? before
    const node = this.driver.insert(index, item, key)
    parent.insertBefore(node, ref_node)
  }

  patch_updates(ids: readonly number[], keys: readonly string[], items: readonly T[]): void {
    const len = ids.length;
    if (len === 0) return;

    const driver = this.driver;
    const masks = driver.__masks;

    // Если все обновления в батче по одному ключу (частый случай: partial update или select row) —
    // вычисляем маску ОДИН раз вне цикла!
    const first_key = keys[0];
    let same_key = true;

    for (let k = 1; k < len; k++) {
      if (keys[k] !== first_key) {
        same_key = false;
        break;
      }
    }

    if (same_key) {
      const mask = first_key ? (masks[first_key] ?? 0x7fffffff) : 0x7fffffff;

      for (let k = 0; k < len; k++) {
        driver.patch(ids[k], mask, items[k]);
      }

      return;
    }

    for (let k = 0; k < len; k++) {
      const key = keys[k];
      const mask = key ? (masks[key] ?? 0x7fffffff) : 0x7fffffff;
      driver.patch(ids[k], mask, items[k]);
    }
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

/** 2. Адаптер для AoS-инстансов под протокол ($parent, $before, $it, $index) => patchFn */
class AosListAdapter<T> implements ListStorageAdapter<T> {
  private readonly patches: ItemPatchFn<T>[] = [];
  private readonly first_nodes: Node[] = [];
  private readonly masks: Record<string, number>;

  constructor(private readonly factory: ItemFactory<T>) {
    this.masks = factory.__masks ?? {};
  }

  get size(): number {
    return this.patches.length;
  }

  private spawn(target: Node, before: Node | null, item: T, index: number): { first: Node; patch: ItemPatchFn<T> } {
    const prev = before ? before.previousSibling : target.lastChild;
    const patch = this.factory(target, before, item, index);
    const first = (prev ? prev.nextSibling : target.firstChild)!;
    return { first, patch };
  }

  mount_item(target: Node, before: Node | null, item: T, index: number): void {
    const { first, patch } = this.spawn(target, before, item, index);
    this.first_nodes[index] = first;
    this.patches[index] = patch;
  }

  append_item(target: Node, before: Node | null, item: T, index: number): void {
    const { first, patch } = this.spawn(target, before, item, index);
    this.first_nodes.push(first);
    this.patches.push(patch);
  }

  insert_item(parent: Element, before: Node | null, index: number, item: T, key: number): void {
    const ref_node = this.first_nodes[index] ?? before;
    const { first, patch } = this.spawn(parent, ref_node, item, key);
    this.first_nodes.splice(index, 0, first);
    this.patches.splice(index, 0, patch);
  }

  patch_at(index: number, key: string, item: T): void {
    const mask = key ? (this.masks[key] ?? 0x7fffffff) : 0x7fffffff;
    this.patches[index]?.(mask, item, index);
  }

  swap_items(parent: Node, i: number, j: number): void {
    if (i === j) return;
    const node_a = this.first_nodes[i];
    const node_b = this.first_nodes[j];
    if (!node_a || !node_b) return;

    swap_dom_nodes(parent, node_a, node_b);
    this.first_nodes[i] = node_b;
    this.first_nodes[j] = node_a;

    const patch_a = this.patches[i];
    this.patches[i] = this.patches[j];
    this.patches[j] = patch_a;
  }

  remove_indices(parent: Node, removes: ReadonlySet<number>): void {
    for (const idx of removes) {
      const start = this.first_nodes[idx];
      if (!start) continue;
      // Граница следующего элемента (или null, если элемент последний)
      const end = idx + 1 < this.first_nodes.length ? this.first_nodes[idx + 1] : null;
      let cursor: Node | null = start;
      while (cursor !== null && cursor !== end) {
        const next = cursor.nextSibling;
        parent.removeChild(cursor);
        cursor = next;
      }
      (this.first_nodes as unknown[])[idx] = null;
      (this.patches as unknown[])[idx] = null;
    }

    let write = 0;
    for (let read = 0; read < this.patches.length; read++) {
      if (this.patches[read] !== null) {
        this.first_nodes[write] = this.first_nodes[read];
        this.patches[write] = this.patches[read];
        write++;
      }
    }
    this.first_nodes.length = write;
    this.patches.length = write;
  }

  clear_all(parent: Element, exclusive: boolean): void {
    const len = this.first_nodes.length;
    if (len === 0) return;

    if (exclusive) {
      parent.textContent = '';
    } else {
      // Удаляем весь непрерывный диапазон узлов от первого элемента до конца списка
      const last = this.first_nodes[len - 1];
      let end: Node | null = last.nextSibling;
      // Если последний элемент многоузловой, доходим до якоря или конца контейнера
      let cursor: Node | null = this.first_nodes[0];

      while (cursor !== null) {
        const next = cursor.nextSibling;
        parent.removeChild(cursor);
        if (cursor === last && (next === null || next.nodeType === 8)) break;
        cursor = next;
      }
    }

    this.first_nodes.length = 0;
    this.patches.length = 0;
  }

  patch_all(dirty: number): void {
    for (let i = 0; i < this.patches.length; i++) {
      this.patches[i]?.(dirty);
    }
  }
}

export function create_list_adapter<T>(factory: ItemFactory<T>): ListStorageAdapter<T> {
  if (factory.__soa) {
    return new SoaListAdapter<T>(factory as unknown as SoaListDriver<T>);
  }

  return new AosListAdapter<T>(factory);
}
