import type { SlotId } from '@/stillflow-final-compiler/00-core/ids'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { BlockEmitter, DesugarContext } from '../context'
import { ForFlags } from '@/stillflow-final-compiler/00-core/hir.core'

export function desugar_for(
  node: Extract<SurfaceHIR, { kind: 'for' }>,
  has_next_sibling: boolean,
  is_exclusive: boolean,
  emitter: BlockEmitter,
  ctx: DesugarContext,
  parent_slot: SlotId | null = null
): void {
  const anchor_slot: SlotId = ctx.alloc_slot()
  const mask = ctx.get_mask(node.id)

  // Дешугарим тело элемента цикла в отдельный CoreBlock
  const item_block = ctx.desugar_block(node.body, null)

  // Вычисляем 4-битную маску специализации (0..15) для синтеза мономорфного хелпера
  let flags = ForFlags.NONE

  if (is_exclusive) {
    flags |= ForFlags.IS_EXCLUSIVE
  }

  // SoA возможен, если у элемента цикла ровно 1 корневой HTML-элемент и он clonable (не содержит вложенных <if>/<for>/<mount>)
  const is_soa =
    node.body.length === 1 &&
    node.body[0].kind === 'element' &&
    ctx.is_clonable(node.body[0].id)

  if (is_soa) {
    flags |= ForFlags.IS_SOA
  }

  // Нужен ли вызов unmount() при удалении строк
  if (item_block.unmount.length > 0) {
    flags |= ForFlags.HAS_UNMOUNT
  }

  // Есть ли внутри строки зависимости от внешних реактивных переменных (кроме $it и $index)
  const LOOP_VAR_BIT = 1 << 30
  const has_external_reactive_deps = node.body.some((child) => (ctx.get_mask(child.id) & ~LOOP_VAR_BIT) !== 0)

  const has_nested_patches = !is_soa && item_block.patch.length > 0

  if (has_external_reactive_deps || has_nested_patches) {
    flags |= ForFlags.HAS_PATCH_ALL
  }

  emitter.mount.push({
    kind: 'AllocSlot',
    slot: anchor_slot,
  })

  emitter.mount.push({
    kind: 'MountCollection',
    anchor_slot,
    collection: node.collection,
    item: node.item,
    index: node.index,
    item_block,
    parent_slot,
    flags,
    has_next_sibling,
  })

  // Коллекция может обновиться либо при изменении самой ссылки collection, либо при изменении внешних реактивных зависимостей
  const total_patch_mask = mask

  emitter.patch.push({
    kind: 'PatchCollection',
    mask: total_patch_mask,
    anchor_slot,
    parent_slot,
    collection: node.collection,
    item: node.item,
    index: node.index,
    item_block,
    flags,
    has_next_sibling,
  })

  emitter.unmount.push({
    kind: 'DisposeSlot',
    slot: anchor_slot,
  })
}
