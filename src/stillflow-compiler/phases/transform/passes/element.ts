import { types } from "@babel/core"
import { ConversionStep } from "@/stillflow-compiler/phases/transform/types"

import { babel_guard, sequence } from "@/stillflow-compiler/combinators"
import { is_component_tag, getname } from "@/stillflow-compiler/phases/transform/utils/jsx-names"

import { convert_attributes_pass } from "@/stillflow-compiler/phases/transform/passes/attribute"

const is_html_element = (node: types.Node): node is types.JSXElement => {
  return types.isJSXElement(node) && !is_component_tag(getname(node.openingElement.name))
}

export const element_pass: ConversionStep = sequence(
  babel_guard(is_html_element),
  (node, context) => {
    return {
      id: context.next_id(),
      kind: 'Element',
      tag: getname(node.openingElement.name),
      attributes: convert_attributes_pass(node.openingElement.attributes, context) || [],
      children: context.visit_many(node.children)
    }
  }
)