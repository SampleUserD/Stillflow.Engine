import { HIRNode, Phase01Context, Step, pipe, guard } from '@/stillflow-new-compiler/00-00-shared'
import { types } from '@babel/core'

export const convert_fragment: Step<types.JSXFragment, HIRNode[] | HIRNode, Phase01Context> = pipe(
  guard(types.isJSXFragment),
  (node, context) => {
    return context.visit_many(node.children, context)
  }
)