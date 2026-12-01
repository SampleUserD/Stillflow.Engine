import type { DesugarStep } from "@/stillflow-compiler/phases/desugaring/nodes"

export const desugar_for_pass: DesugarStep = (wrapper, context) => {
  if (wrapper.node.kind !== 'Element' || wrapper.node.tag !== 'for') {
    return null
  }

  const select_attribute = wrapper.desugar_meta.clean_attributes.find(attribute => attribute.type === 'expression' && attribute.name === 'select')
  const select_code = select_attribute?.type === 'expression' ? select_attribute.code : '[]'
  const select_refs = select_attribute?.type === 'expression' ? select_attribute.refs : []

  const next_scope = {
    for_node_id: wrapper.node.id,
    item_name: '$it',
    index_name: '$index'
  }

  const inner_context = context.with_loop_scope(next_scope)

  return {
    ...wrapper,
    verdicts: {
      ...wrapper.verdicts,
      kind: 'for',
      has_dynamic_bindings: true
    },
    desugar_meta: {
      ...wrapper.desugar_meta,
      for_specs: {
        select_code,
        select_refs,
        item_name: '$it',
        index_name: '$index',
        on_add: null
      }
    },
    children: inner_context.desugar_many(wrapper.children)
  }
}