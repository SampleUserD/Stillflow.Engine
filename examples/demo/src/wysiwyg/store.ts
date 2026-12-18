import { collections } from '@stillflow/engine'
import { BlockFactory, EditorBlock, EditorStore, SerializedBlock } from './types'

export function create_editor_store(factory: BlockFactory): EditorStore {
  const state = new Map<string, any>()
  state.set('status', 'Готов к работе · 4 блока')

  return {
    blocks: collections.Flushable.fenwick<EditorBlock>(),
    registry: new Map<number, EditorBlock>(),
    undo_stack: [],
    state,
    next_uid: 1,
    factory,
    update: () => { }
  }
}

export function get_status(store: EditorStore): string {
  return store.state.get('status') ?? ''
}

export function build_block(store: EditorStore, data: SerializedBlock): EditorBlock {
  const uid = store.next_uid++
  const block = store.factory(uid, data, store)
  store.registry.set(uid, block)
  return block
}

export function find_logical_index(store: EditorStore, uid: number): number {
  if (!store.registry.has(uid)) return -1

  let found = -1
  store.blocks.for_each((b, logical_idx) => {
    if (b.uid === uid) found = logical_idx
  })
  return found
}

function save_snapshot(store: EditorStore): void {
  store.undo_stack.push(store.blocks.serialize((b) => b.snapshot()))
}

export function insert_after_uid(store: EditorStore, uid: number, data: SerializedBlock): void {
  save_snapshot(store)
  const idx = find_logical_index(store, uid)
  const target_idx = idx === -1 ? store.blocks.size : idx + 1
  const block = build_block(store, data)

  store.blocks.insert(target_idx, block)
  store.state.set('status', `Вставлен блок (${data.kind}) на позицию #${target_idx} · Всего: ${store.blocks.size}`)

  queueMicrotask(() => block.focus())
}

export function replace_block_at(store: EditorStore, uid: number, data: SerializedBlock): void {
  save_snapshot(store)
  const idx = find_logical_index(store, uid)
  if (idx === -1) return

  store.registry.delete(uid)
  const next_block = build_block(store, data)

  store.blocks.remove(idx)
  store.blocks.insert(idx, next_block)
  store.state.set('status', `Блок #${idx} преобразован в ${data.kind}`)

  queueMicrotask(() => next_block.focus())
}

export function remove_block_by_uid(store: EditorStore, uid: number): void {
  if (store.blocks.size <= 1) return
  save_snapshot(store)
  const idx = find_logical_index(store, uid)
  if (idx === -1) return

  const prev_block = idx > 0 ? store.blocks.at(idx - 1) : null
  store.registry.delete(uid)
  store.blocks.remove(idx)
  store.state.set('status', `Удалён блок #${idx} · Всего: ${store.blocks.size}`)

  queueMicrotask(() => prev_block?.focus())
}

export function move_block_by_uid(store: EditorStore, uid: number, delta: -1 | 1): void {
  const idx = find_logical_index(store, uid)
  const target = idx + delta
  if (idx === -1 || target < 0 || target >= store.blocks.size) return

  save_snapshot(store)
  store.blocks.swap(idx, target)
  store.state.set('status', `Перемещён блок #${idx} ↔ #${target}`)
}

export function stress_insert_1000(store: EditorStore): void {
  save_snapshot(store)
  const mid = Math.floor(store.blocks.size / 2)
  const t0 = performance.now()

  for (let i = 0; i < 1000; i++) {
    const block = build_block(store, { kind: 'paragraph', text: `PMA-блок #${i + 1} (вставлен в середину)` })
    store.blocks.insert(mid + i, block)
  }

  const dt = (performance.now() - t0).toFixed(2)
  store.state.set('status', `⚡ Вставлено 1 000 блоков в середину за ${dt} мс (JS) · Всего блоков: ${store.blocks.size}`)
}

export function undo_last(store: EditorStore): void {
  const prev = store.undo_stack.pop()
  if (!prev) {
    store.state.set('status', 'История Undo пуста')
    return
  }

  store.registry.clear()
  store.blocks.deserialize(prev.map((item) => build_block(store, item)))
  store.state.set('status', `↩ Откат состояния · Всего блоков: ${store.blocks.size}`)
}

export function export_json(store: EditorStore): void {
  const json = JSON.stringify(store.blocks.serialize((b) => b.snapshot()), null, 2)
  console.log('[Stillflow WYSIWYG JSON]:\n', json)
  store.state.set('status', `JSON документа выведен в консоль (${store.blocks.size} блоков)`)
}

export function init_document(store: EditorStore): void {
  store.blocks.attach([
    build_block(store, { kind: 'heading', text: 'Stillflow Block Editor (PMA + Fenwick Tree)' }),
    build_block(store, {
      kind: 'paragraph',
      text: 'Нажмите Enter в конце строки для вставки абзаца. Слэш-команды: /h1, /todo, /code или /widget + Enter.',
    }),
    build_block(store, {
      kind: 'todo',
      text: 'Клик по чекбоксу перерисовывает только этот блок через локальный $self()',
      done: true,
    }),
    build_block(store, { kind: 'counter', count: 1 }),
  ])
}
