import type { AnnotatedNode, DesugarContext } from "@/stillflow-compiler/phases/desugaring/nodes"
import type { IfBranch } from "@/stillflow-compiler/phases/desugaring/nodes/node.annotation"

import { group_adjacent } from "@/stillflow-compiler/combinators"

const get_element_tag = (wrapper: AnnotatedNode): string => {
  return wrapper.node.kind === 'Element' ? wrapper.node.tag : String()
}

const check_attribute_name = (name: string): boolean => {
  return name === 'condition' || name === 'when'
}

const extract_condition = (wrapper: AnnotatedNode): { code: string; refs: readonly string[] } => {
  const attribute = wrapper.desugar_meta.clean_attributes.find(attribute => attribute.type === 'expression' && check_attribute_name(attribute.name))

  if (attribute?.type === 'expression') {
    return {
      code: attribute.code,
      refs: attribute.refs
    }
  }

  return {
    code: 'false',
    refs: []
  }
}

const CONTINUATION_TAGS = new Set(['elif', 'else'])

export const group_if_chains_pass = group_adjacent<AnnotatedNode, DesugarContext>({
  starts(item) {
    return get_element_tag(item) === 'if'
  },

  continues(chain, next) {
    const last_tag = get_element_tag(chain[chain.length - 1])

    return last_tag !== 'else' && CONTINUATION_TAGS.has(get_element_tag(next))
  },

  build(chain, ctx) {
    const head = chain[0]

    const branches: IfBranch[] = chain.map(node => {
      const is_else = get_element_tag(node) === 'else'
      const condition = is_else ? { code: null, refs: [] } : extract_condition(node)

      return {
        refs: condition.refs,
        condition: condition.code,
        children: ctx.desugar_many(node.children)
      }
    })

    return {
      ...head,
      verdicts: {
        ...head.verdicts,
        kind: 'if',
        has_dynamic_bindings: true
      },
      desugar_meta: {
        ...head.desugar_meta,
        branches
      },
      children: []
    }
  }
})