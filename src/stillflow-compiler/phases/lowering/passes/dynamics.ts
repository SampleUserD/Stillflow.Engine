import type { CollectedNode } from '@/stillflow-compiler/phases/collect'
import type { RegId } from '@/stillflow-compiler/program'
import type { SubProgramBuilder } from '../builder'

export function emit_node_dynamics(wrapper: CollectedNode, target_reg: RegId, sp: SubProgramBuilder, is_existing_slot = false): void {
  const { node, desugar_meta } = wrapper.annotated

  if (node.kind === 'DynamicText') {
    const expr_id = sp.prog.get_expr_id(node.value.code)
    const { mask } = sp.prog.get_dirty(node.value.code)

    if (is_existing_slot) {
      sp.emit_mount({ op: 'SET_TEXT', target: target_reg, expr_id })
    } else {
      sp.emit_mount({ op: 'CREATE_DYN_TEXT', dst: target_reg, expr_id })
    }

    sp.emit_patch(mask, { op: 'PATCH_TEXT', target: target_reg, expr_id })

    return
  }

  if (node.kind === 'Expression') {
    const expr_id = sp.prog.get_expr_id(node.code)
    const { mask } = sp.prog.get_dirty(node.code)

    sp.emit_mount({ op: 'CREATE_DYN_TEXT', dst: target_reg, expr_id })
    sp.emit_patch(mask, { op: 'PATCH_TEXT', target: target_reg, expr_id })

    return
  }

  for (const attr of desugar_meta.clean_attributes) {
    if (attr.type === 'expression') {
      const name = attr.name as string

      const expr_id = sp.prog.get_expr_id(attr.code)
      const { mask } = sp.prog.get_dirty(attr.code)

      sp.emit_mount({ op: 'SET_DYN_ATTR', target: target_reg, name, expr_id })
      sp.emit_patch(mask, { op: 'PATCH_ATTR', target: target_reg, name, expr_id })
    }
  }

  for (const ev of desugar_meta.events) {
    const handler_expr_id = sp.prog.get_expr_id(ev.handler)

    sp.emit_mount({
      op: 'BIND_EVENT',
      target: target_reg,
      event_name: ev.name,
      handler_expr_id,
      delegated: ev.delegated,
    })
  }
}
