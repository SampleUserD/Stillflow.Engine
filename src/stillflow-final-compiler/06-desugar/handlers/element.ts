import type { SlotId } from '@/stillflow-final-compiler/00-core/ids'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { StaticSubtree, CoreMountOp, CorePatchOp } from '@/stillflow-final-compiler/00-core/hir.core'
import type { BlockEmitter, DesugarContext } from '../context'

export function desugar_element(
  node: Extract<SurfaceHIR, { kind: 'element' }>,
  parent_slot: SlotId | null,
  has_next_sibling: boolean,
  emitter: BlockEmitter,
  ctx: DesugarContext
): void {
  // Вариант А: Весь каркас тегов под этим элементом неизменен (is_clonable === true)
  // Упаковываем структуру в универсальный MountStaticSubtree + выносим динамические дырки в patch!
  if (ctx.is_clonable(node.id)) {
    const root_slot = ctx.alloc_slot()
    const inner_slots: Array<{ slot: SlotId; path: readonly number[] }> = []
    const deferred_mounts: CoreMountOp[] = []
    const deferred_patches: CorePatchOp[] = []

    const build_static_tree = (
      el: Extract<SurfaceHIR, { kind: 'element' }>,
      current_slot: SlotId,
      current_path: readonly number[]
    ): StaticSubtree => {
      const static_attrs: Array<{ readonly name: string; readonly value: string | boolean }> = []

      for (const attr of el.attributes) {
        if (attr.value.kind === 'literal' && (typeof attr.value.value === 'string' || typeof attr.value.value === 'boolean')) {
          static_attrs.push({ name: attr.name, value: attr.value.value })
        } else {
          // Динамический атрибут или обработчик события -> регистрируем слот текущего элемента (если ещё не зарегистрирован)
          // и эмитим первичную установку + патч (если mask !== 0)
          deferred_mounts.push({
            kind: 'SetExprAttr',
            slot: current_slot,
            name: attr.name,
            expr: attr.value,
          })

          const el_mask = ctx.get_mask(el.id)

          if (el_mask !== 0 && attr.value.kind !== 'arrow-fn') {
            deferred_patches.push({
              kind: 'PatchAttr',
              mask: el_mask,
              slot: current_slot,
              name: attr.name,
              expression: attr.value,
            })
          }
        }
      }

      const static_children: Array<StaticSubtree | { readonly text: string } | { readonly slotPlaceholder: SlotId }> = []

      el.children.forEach((child, child_index) => {
        const child_path = [...current_path, child_index]

        if (child.kind === 'element') {
          const child_slot = ctx.alloc_slot()
          const has_expr_attr = child.attributes.some((a) => a.value.kind !== 'literal')

          if (!ctx.is_static(child.id) || has_expr_attr) {
            inner_slots.push({ slot: child_slot, path: child_path })
          }

          static_children.push(build_static_tree(child, child_slot, child_path))

          return
        }

        if (child.kind === 'text') {
          if (child.expression.kind === 'literal') {
            static_children.push({ text: String(child.expression.value ?? '') })
          } else {
            const text_slot = ctx.alloc_slot()
            inner_slots.push({ slot: text_slot, path: child_path })
            static_children.push({ slotPlaceholder: text_slot })

            deferred_mounts.push({
              kind: 'SetText', // или PatchText в mount (или добавь SetText в CoreMountOp -> _r1.data = expr)
              slot: text_slot,
              expression: child.expression,
              has_next_sibling: true,
              parent_slot
            })

            const text_mask = ctx.get_mask(child.id)

            if (text_mask !== 0) {
              deferred_patches.push({
                kind: 'PatchText',
                mask: text_mask,
                slot: text_slot,
                expression: child.expression,
              })
            }
          }
        }
      })

      return {
        tag: el.tag,
        attrs: static_attrs,
        children: static_children,
      }
    }

    const tree = build_static_tree(node, root_slot, [])

    emitter.mount.push({
      kind: 'MountStaticSubtree',
      root_slot,
      parent_slot,
      tree,
      inner_slots,
      has_next_sibling,
    })
    emitter.mount.push(...deferred_mounts)
    emitter.patch.push(...deferred_patches)

    return
  }

  // Вариант Б: Внутри элемента есть структурная динамика (<if>, <for>, <mount>, <target>, call-node)
  // Раскладываем в явные атомарные команды создания элемента и атрибутов
  const el_slot = ctx.alloc_slot()

  emitter.mount.push({
    kind: 'AllocSlot',
    slot: el_slot,
  })

  emitter.mount.push({
    kind: 'CreateElement',
    slot: el_slot,
    tag: node.tag,
    parent_slot,
    has_next_sibling,
  })

  const el_mask = ctx.get_mask(node.id)
  for (const attr of node.attributes) {
    if (attr.value.kind === 'literal' && (typeof attr.value.value === 'string' || typeof attr.value.value === 'boolean')) {
      emitter.mount.push({
        kind: 'SetStaticAttr',
        slot: el_slot,
        name: attr.name,
        value: attr.value.value,
      })
    } else {
      emitter.mount.push({
        kind: 'SetExprAttr',
        slot: el_slot,
        name: attr.name,
        expr: attr.value,
      })

      if (el_mask !== 0 && attr.value.kind !== 'arrow-fn') {
        emitter.patch.push({
          kind: 'PatchAttr',
          mask: el_mask,
          slot: el_slot,
          name: attr.name,
          expression: attr.value,
        })
      }
    }
  }

  // Дешугарим детей внутрь созданного el_slot
  const children_block = ctx.desugar_block(node.children, el_slot)
  emitter.mount.push(...children_block.mount)
  emitter.patch.push(...children_block.patch)
  emitter.unmount.push(...children_block.unmount)
}
