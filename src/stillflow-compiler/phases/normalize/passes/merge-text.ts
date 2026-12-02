import type { AnnotatedNode } from "@/stillflow-compiler/phases/desugaring"
import { group_adjacent } from "@/stillflow-compiler/combinators"

const is_static_text = (wrapper: AnnotatedNode): boolean => wrapper.node.kind === 'StaticText'

export const merge_adjacent_text_pass = group_adjacent<AnnotatedNode, unknown>({
  starts: is_static_text,

  continues(_chain, next) {
    return is_static_text(next)
  },

  build(chain) {
    if (chain.length === 1) {
      return chain[0]
    }

    const head = chain[0]
    const merged_value = chain.map(item => item.node.kind === 'StaticText' ? item.node.value : String()).join(String())

    return {
      ...head,
      node: {
        id: head.node.id,
        kind: 'StaticText',
        value: merged_value
      }
    }
  }
})