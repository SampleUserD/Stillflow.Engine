import { types } from "@babel/core"
import type { ConversionStep, ConversionContext } from "@/stillflow-compiler/phases/transform/types"
import type { Nodes } from "@/stillflow-compiler/phases/transform"

import { choice, iterate } from "@/stillflow-compiler/combinators"

import { component_pass } from "@/stillflow-compiler/phases/transform/passes/component"
import { element_pass } from "@/stillflow-compiler/phases/transform/passes/element"
import { dynamic_expression_pass } from "@/stillflow-compiler/phases/transform/passes/dynamic-expression"
import { static_text_pass } from "@/stillflow-compiler/phases/transform/passes/static-text"
import { fragment_pass } from "@/stillflow-compiler/phases/transform/passes/fragment"

const convert_single_node: ConversionStep = choice(
  component_pass,
  choice(
    element_pass,
    choice(
      static_text_pass,
      choice(
        dynamic_expression_pass,
        fragment_pass
      )
    )
  )
)

const convert_many_nodes = iterate(convert_single_node)

export function convert_babel_to_stillflow(root: types.Node, serialize: (node: types.Node) => string) {
  let sequence_id = 1

  const context: ConversionContext = {
    next_id: () => sequence_id++,
    serialize,
    visit_single(node) {
      return convert_single_node(node, context)
    },
    visit_many(nodes) {
      return convert_many_nodes(nodes, context)
    }
  }

  return convert_single_node(root, context) as Nodes
}