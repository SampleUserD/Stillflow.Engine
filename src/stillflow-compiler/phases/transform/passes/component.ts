import { types } from "@babel/core"
import { ConversionStep } from "@/stillflow-compiler/phases/transform/types"

import { babel_guard, sequence } from "@/stillflow-compiler/combinators"
import { is_component_tag, getname } from "@/stillflow-compiler/phases/transform/utils/jsx-names"
import { convert_attributes_pass } from "@/stillflow-compiler/phases/transform/passes/attribute"

const is_component = (node: types.Node): node is types.JSXElement => {
  return types.isJSXElement(node) && is_component_tag(getname(node.openingElement.name))
}

export const component_pass: ConversionStep = sequence(
  babel_guard(is_component),
  (node, context) => {
    return {
      id: context.next_id(),
      kind: 'Component',
      name: getname(node.openingElement.name),
      props: convert_attributes_pass(node.openingElement.attributes, context) || [],
      children: context.visit_many(node.children)
    }
  }
)