import { types } from '@babel/core'

import { getname } from '@/stillflow-new-compiler/01-00-conversion/get-name'
import { HIRNode, Phase01Context, Step, pipe, guard } from '@/stillflow-new-compiler/00-00-shared'
import { convert_attributes } from '@/stillflow-new-compiler/01-00-conversion/passes/pass.attribute'

export const convert_element: Step<types.Node, HIRNode | HIRNode[], Phase01Context> = pipe(
  guard(types.isJSXElement),
  (node, context) => {
    return {
      id: context.ids.next(),
      kind: 'element',
      tag: getname(node.openingElement.name),
      attributes: convert_attributes(node.openingElement.attributes, context),
      children: context.visit_many(node.children, context)
    }
  }
)