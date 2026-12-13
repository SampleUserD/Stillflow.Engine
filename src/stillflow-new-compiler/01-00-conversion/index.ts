import { types } from '@babel/core'

import { convert_element } from '@/stillflow-new-compiler/01-00-conversion/passes/pass.element'
import { convert_expression } from '@/stillflow-new-compiler/01-00-conversion/passes/pass.expression'
import { convert_fragment } from '@/stillflow-new-compiler/01-00-conversion/passes/pass.fragment'
import { convert_text } from '@/stillflow-new-compiler/01-00-conversion/passes/pass.text'

import { Attribute, CompilationTables, HIRNode, NodeIdGenerator, Phase01Context, choice, iterate } from '@/stillflow-new-compiler/00-00-shared'
import { LexicalScope } from '@/stillflow-new-compiler/vm-abstracts/vm.target'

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

export function convert(root: types.Node, ids: NodeIdGenerator, base: Pick<CompilationTables, 'helpers' | 'lexical_scope'>): { node: HIRNode | HIRNode[], context: Phase01Context } {
  const context: Phase01Context = {
    ...base,
    ids,
    component_defs: new Map(),
    helpers: new Map(),
    components: new Map(),
    scope_keys: new Map(),
    component_scopes: new Map(),
    visit_single: convert_single,
    visit_many: convert_many
  }

  const collect_all_components = (scope: LexicalScope, prefix = String()) => {
    for (const [name, definition] of scope.components) {
      const unique_name = prefix ? `${prefix}$${name}` : name

      context.components.set(unique_name, convert_single(definition.body, context) as HIRNode)
      context.component_defs.set(unique_name, definition)

      if (definition.lexical_scope) {
        context.scope_keys.set(definition.lexical_scope, unique_name)
        context.component_scopes.set(unique_name, definition.lexical_scope)
        collect_all_components(definition.lexical_scope, unique_name)
      }
    }
  }

  collect_all_components(base.lexical_scope)

  return {
    node: convert_single(root, context),
    context
  }
}