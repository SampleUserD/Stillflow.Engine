import * as collections from '@/stillflow-collection';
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
  swap_items(parent: Node, before: Node | null, i: number, j: number): void;
  insert_item(parent: Element, before: Node | null, index: number, item: T, key: number): void
  remove_indices(parent: Node, before: Node | null, removes: ReadonlySet<number>): void;
  clear_all(parent: Element, before: Node | null, exclusive: boolean): void;
  patch_all?(dirty: number, source: collections.Flushable<T>): void;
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

  swap_items(parent: Node, before: Node | null, i: number, j: number): void {
    if (i === j) return;
    const roots = this.driver.__roots;
    swap_dom_nodes(parent, roots[i], roots[j]);
    this.driver.swap(i, j);
  }

  remove_indices(parent: Node, _: Node | null, removes: ReadonlySet<number>): void {
    const sorted = Array.from(removes).sort((a, b) => b - a);
    const roots = this.driver.__roots;
    for (let k = 0; k < sorted.length; k++) {
      const idx = sorted[k];
      parent.removeChild(roots[idx]);
      this.driver.remove(idx);
    }
  }

  clear_all(parent: Element, _: Node | null, exclusive: boolean): void {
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

  patch_all(dirty: number, source: collections.Flushable<T>): void {
    const len = this.driver.__roots.length;

    if (len === 0) {
      return;
    }

    for (let i = 0; i < len; i++) {
      this.driver.patch(i, dirty, source.at(i));
    }
  }
}

/** 2. Адаптер для AoS-инстансов под протокол ($parent, $before, $it, $index) => patchFn */
/** 2. Адаптер для AoS-инстансов на стабильных строковых маркерах */
class AosListAdapter<T> implements ListStorageAdapter<T> {
  private readonly patches: ItemPatchFn<T>[] = [];
  private readonly markers: Comment[] = [];
  private readonly masks: Record<string, number>;
  private start_marker: Comment | null = null;

  constructor(private readonly factory: ItemFactory<T>) {
    this.masks = factory.__masks ?? {};
  }

  get size(): number {
    return this.patches.length;
  }

  private ensure_start_marker(target: Node, before: Node | null): Comment {
    if (!this.start_marker) {
      this.start_marker = document.createComment('');
      target.insertBefore(this.start_marker, before);
    }
    return this.start_marker;
  }

  private spawn(target: Node, before: Node | null, item: T, index: number): { marker: Comment; patch: ItemPatchFn<T> } {
    this.ensure_start_marker(target, before);
    const marker = document.createComment('');
    target.insertBefore(marker, before);
    const patch = this.factory(target, marker, item, index);
    return { marker, patch };
  }

  private left_bound(index: number): Comment {
    return index === 0 ? this.start_marker! : this.markers[index - 1];
  }

  private move_after(parent: Node, left: Node, right_inclusive: Node, insert_before: Node | null): void {
    let cursor = left.nextSibling;
    while (cursor !== null) {
      const next = cursor.nextSibling;
      parent.insertBefore(cursor, insert_before);
      if (cursor === right_inclusive) break;
      cursor = next;
    }
  }

  mount_item(target: Node, before: Node | null, item: T, index: number): void {
    const { marker, patch } = this.spawn(target, before, item, index);
    this.markers[index] = marker;
    this.patches[index] = patch;
  }

  append_item(target: Node, before: Node | null, item: T, index: number): void {
    const { marker, patch } = this.spawn(target, before, item, index);
    this.markers.push(marker);
    this.patches.push(patch);
  }

  insert_item(parent: Element, before: Node | null, index: number, item: T, key: number): void {
    // Вставляем строго перед маркером элемента `index` (или перед хвостовым `before`, если вставка в конец)
    const ref_before = index < this.markers.length ? this.markers[index] : before;
    // Но если index < markers.length, нам нужно встать ПЕРЕД первым узлом строки `index`, т.е. сразу ПОСЛЕ left_bound(index)!
    const actual_before =
      this.markers.length > 0 && index < this.markers.length
        ? this.left_bound(index).nextSibling
        : before;

    const { marker, patch } = this.spawn(parent, actual_before, item, index);
    this.markers.splice(index, 0, marker);
    this.patches.splice(index, 0, patch);
  }

  patch_at(index: number, key: string, item: T): void {
    const mask = key ? (this.masks[key] ?? 0x7fffffff) : 0x7fffffff;
    this.patches[index]?.(mask, item, index);
  }

  private move_range(parent: Node, first: Node, last_inclusive: Node, insert_before: Node | null): void {
    let cursor: Node | null = first;
    while (cursor !== null) {
      const next = cursor.nextSibling;
      parent.insertBefore(cursor, insert_before);
      if (cursor === last_inclusive) break;
      cursor = next;
    }
  }

  swap_items(parent: Node, _before: Node | null, i: number, j: number): void {
    if (i === j) return;
    if (i > j) {
      const tmp = i;
      i = j;
      j = tmp;
    }

    const marker_a = this.markers[i];
    const marker_b = this.markers[j];
    if (!marker_a || !marker_b) return;

    const first_a = this.left_bound(i).nextSibling!;
    const first_b = this.left_bound(j).nextSibling!;

    if (marker_a === this.left_bound(j)) {
      this.move_range(parent, first_b, marker_b, first_a);
    } else {
      const after_b = marker_b.nextSibling;
      this.move_range(parent, first_b, marker_b, first_a);
      this.move_range(parent, first_a, marker_a, after_b);
    }

    this.markers[i] = marker_b;
    this.markers[j] = marker_a;

    const patch_a = this.patches[i];
    this.patches[i] = this.patches[j];
    this.patches[j] = patch_a;
  }

  remove_indices(parent: Node, _before: Node | null, removes: ReadonlySet<number>): void {
    const sorted = Array.from(removes).sort((a, b) => b - a);
    for (let k = 0; k < sorted.length; k++) {
      const idx = sorted[k];
      const marker = this.markers[idx];
      if (!marker) continue;

      const patch = this.patches[idx] as ItemPatchFn<T> & { unmount?: () => void };
      patch?.unmount?.();

      // Удаляем все оставшиеся узлы в полуинтервале (left_bound(idx), marker] включительно
      const left = this.left_bound(idx);
      let cursor = left.nextSibling;
      while (cursor !== null) {
        const next = cursor.nextSibling;
        const is_end = cursor === marker;
        if (cursor.parentNode === parent) {
          parent.removeChild(cursor);
        }
        if (is_end) break;
        cursor = next;
      }

      this.markers.splice(idx, 1);
      this.patches.splice(idx, 1);
    }
  }

  clear_all(parent: Element, before: Node | null, exclusive: boolean): void {
    for (let i = 0; i < this.patches.length; i++) {
      (this.patches[i] as ItemPatchFn<T> & { unmount?: () => void })?.unmount?.();
    }

    if (exclusive) {
      parent.textContent = '';
    } else if (this.start_marker && this.start_marker.parentNode === parent) {
      let cursor: Node | null = this.start_marker;

      while (cursor !== null && cursor !== before) {
        const next = cursor.nextSibling;
        parent.removeChild(cursor);
        cursor = next;
      }
    }

    this.start_marker = null;
    this.markers.length = 0;
    this.patches.length = 0;
  }

  patch_all(dirty: number, source?: { at(i: number): T }): void {
    for (let i = 0; i < this.patches.length; i++) {
      if (source) {
        this.patches[i]?.(dirty, source.at(i), i);
      } else {
        this.patches[i]?.(dirty);
      }
    }
  }
}


export function create_list_adapter<T>(factory: ItemFactory<T>): ListStorageAdapter<T> {
  if (factory.__soa) {
    return new SoaListAdapter<T>(factory as unknown as SoaListDriver<T>);
  }

  return new AosListAdapter<T>(factory);
}
