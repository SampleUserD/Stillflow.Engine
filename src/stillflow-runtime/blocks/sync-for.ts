import type { FlushableCollection } from '@/stillflow-collection/flushable';
import {
  create_list_adapter,
  type ItemFactory,
  type ListStorageAdapter,
} from './list-adapters';

const list_adapters = new WeakMap<Node, ListStorageAdapter<unknown>>();

function sync_for<T>(
  state_key: Node,
  parent: Element,
  before: Node | null,
  exclusive: boolean,
  source: FlushableCollection<T>,
  factory: ItemFactory<T>,
  dirty: number = 0x7fffffff
): void {
  if (!source) {
    return
  }

  let adapter = list_adapters.get(state_key) as ListStorageAdapter<T> | undefined;

  if (!adapter && source.size === 0) {
    return;
  }

  const is_initial_mount = !adapter

  if (!adapter) {
    adapter = create_list_adapter(factory);
    list_adapters.set(state_key, adapter as ListStorageAdapter<unknown>);
  }

  const delta = source.flush();

  const has_collection_deltas =
    delta.clears ||
    delta.removes.size > 0 ||
    delta.swaps.size > 0 ||
    delta.insert_ids.length > 0 ||
    delta.update_ids.length > 0 ||
    delta.addes > 0;

  const need_to_patch_all = !has_collection_deltas || !adapter.patch_updates

  // 1. Первичное монтирование или полная замена (deserialize)
  if (is_initial_mount || delta.replaces) {
    if (!is_initial_mount) {
      adapter.clear_all(parent, before, exclusive);
    }

    const len = source.size;

    if (len === 0) {
      return;
    }

    const target = len > 1 ? document.createDocumentFragment() : parent;
    const target_before = target === parent ? before : null;

    source.for_each((item, i) => {
      adapter!.mount_item(target, target_before, item, i);
    })

    if (target !== parent) {
      parent.insertBefore(target, before);
    }

    if (need_to_patch_all) {
      adapter.patch_all?.(dirty, source);
    }

    return;
  }

  // 2. Полная очистка (clear)
  if (delta.clears) {
    adapter.clear_all(parent, before, exclusive)
  }

  // 3. Удаления, перестановки, точечные патчи
  if (delta.removes.size > 0) {
    adapter.remove_indices(parent, before, delta.removes);
  }

  if (delta.swaps.size > 0) {
    delta.swaps.forEach((j, i) => adapter!.swap_items(parent, before, i, j));
  }

  if (delta.insert_ids.length > 0) {
    for (let k = 0; k < delta.insert_ids.length; k++) {
      const idx = delta.insert_ids[k];
      const key = delta.insert_keys?.[k] ?? idx;
      adapter.insert_item(parent, before, idx, delta.insert_items[k], key);
    }
  }

  if (delta.update_ids.length > 0) {
    if (adapter.patch_updates) {
      adapter.patch_updates(delta.update_ids, delta.update_keys, delta.update_items);
    } else {
      for (let k = 0; k < delta.update_ids.length; k++) {
        adapter.patch_at(delta.update_ids[k], delta.update_keys[k], delta.update_items[k]);
      }
    }
  }

  // 4. Добавление в хвост (add / attach)
  if (delta.addes > 0) {
    const len = source.size;
    const start = len - delta.addes;
    const target = delta.addes > 1 ? document.createDocumentFragment() : parent;
    const target_before = target === parent ? before : null;

    for (let i = start; i < len; i++) {
      adapter.append_item(target, target_before, source.at(i), i);
    }

    if (target !== parent) {
      parent.insertBefore(target, before);
    }
  }

  if (need_to_patch_all) {
    adapter.patch_all?.(dirty, source);
  }
}

export const __mount_for_exclusive = <T>(el: Element, src: FlushableCollection<T>, fn: ItemFactory<T>, dirty: number = 0x7fffffff) =>
  sync_for(el, el, null, true, src, fn, dirty);
export const __patch_for_exclusive = __mount_for_exclusive;

export const __mount_for = <T>(anchor: Node, src: FlushableCollection<T>, fn: ItemFactory<T>, dirty: number = 0x7fffffff) =>
  sync_for(anchor, anchor.parentNode as Element, anchor, false, src, fn, dirty);
export const __patch_for = __mount_for;

export const __unmount_for = (state_key: Node, exclusive = false): void => {
  const adapter = list_adapters.get(state_key);

  if (!adapter) {
    return;
  }

  const parent = exclusive ? (state_key as Element) : (state_key.parentNode as Element | null);

  if (parent) {
    adapter.clear_all(parent, exclusive ? null : state_key, exclusive);
  }

  list_adapters.delete(state_key);
};