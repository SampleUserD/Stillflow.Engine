import { types } from '@babel/core'

import { convert_element } from '@/stillflow-new-compiler/01-00-conversion/passes/pass.element'
import { convert_expression } from '@/stillflow-new-compiler/01-00-conversion/passes/pass.expression'
import { convert_fragment } from '@/stillflow-new-compiler/01-00-conversion/passes/pass.fragment'
import { convert_text } from '@/stillflow-new-compiler/01-00-conversion/passes/pass.text'

import { Attribute, HIRNode, NodeIdGenerator, Phase01Context, choice, iterate } from '@/stillflow-new-compiler/00-00-shared'
import { Component } from '@/stillflow-new-compiler/vm-abstracts/vm.target'

const convert_single = choice(
  convert_element,
  choice(
    convert_fragment,
    choice(
      convert_text,
      convert_expression
    )
  )
)

const convert_many = iterate(convert_single)

export function is_attribute_static(node: Attribute): boolean {
  return node.kind === 'boolean' || (node.kind === 'named' && node.value.kind === 'text')
}

export function is_attribute_dynamic(node: Attribute): boolean {
  return node.kind === 'named' && node.value.kind === 'expression'
}

export function convert(root: types.Node, ids: NodeIdGenerator, components: Map<string, Component>): { node: HIRNode | HIRNode[], context: Phase01Context } {
  const context: Phase01Context = {
    ids,
    components: new Map(),
    visit_single: convert_single,
    visit_many: convert_many
  }

  for (const [name, definition] of components) {
    context.components.set(name, convert_single(definition.body, context) as HIRNode)
  }

  return {
    node: convert_single(root, context),
    context
  }
}