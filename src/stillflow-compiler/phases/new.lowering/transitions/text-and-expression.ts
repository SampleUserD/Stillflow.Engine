import type { TransitionHandler } from "@/stillflow-compiler/phases/new.lowering/fsm"

export const on_blueprint_static_text: TransitionHandler = () => null

export const on_live_static_text: TransitionHandler = (node, context) => {
  if (node.annotated.node.kind !== 'StaticText') {
    return null
  }

  const element_register = context.builder.subprogram.alloc_reg()

  context.builder.subprogram.emit_mount({ op: 'CREATE_STATIC_TEXT', dst: element_register, text: node.annotated.node.value })

  if (context.state === 'live_dom') {
    context.builder.subprogram.emit_mount({ op: 'APPEND', child: element_register, parent: context.parent_register })
  }

  return element_register
}

export const on_blueprint_dynamic_text: TransitionHandler = (node, context) => {
  if (node.annotated.node.kind !== 'DynamicText') {
    return null
  }

  const element_register = context.builder.subprogram.alloc_reg()
  const expression_id = node.context.expressions_ids.get('text')

  if (expression_id === undefined) {
    return null
  }

  context.builder.subprogram.emit_mount({ op: 'CHILD_AT', dst: element_register, src: context.parent_register, index_path: [...context.index_path, context.child_index] })
  context.builder.subprogram.emit_mount({ op: 'PATCH_TEXT', target: element_register, expr_id: expression_id })
  context.builder.subprogram.emit_guarded_patch(node.dirty.mask, [{ op: 'PATCH_TEXT', target: element_register, expr_id: expression_id }])

  return element_register
}

export const on_live_dynamic_text: TransitionHandler = (node, context) => {
  const expression_id = node.context.expressions_ids.get('text')

  if (expression_id === undefined) {
    return null
  }

  const element_register = context.builder.subprogram.alloc_reg()

  context.builder.subprogram.emit_mount({ op: 'CREATE_DYN_TEXT', dst: element_register, expr_id: expression_id })

  if (context.state === 'live_dom') {
    context.builder.subprogram.emit_mount({ op: 'APPEND', child: element_register, parent: context.parent_register })
  }

  context.builder.subprogram.emit_guarded_patch(node.dirty.mask, [{ op: 'PATCH_TEXT', target: element_register, expr_id: expression_id }])

  return element_register
}