import { types } from '@babel/core'

import {
  DynamicText,
  SubroutineCall,
  HIRNode,
  RawExpressionNode,
  ElementNode,
  Phase03Context,
  Semantics,
  NodeVerdict,
  Step,
  pipe,
  guard,
  DesugaringNode,
  LocalScope,
  iterate,
  choice,
  Phase0201Context,
  NodeIdGenerator,
  DesugaredEvent
} from '@/stillflow-new-compiler/00-00-shared'

const is_text = (node: HIRNode): node is Extract<HIRNode, { kind: 'text' }> => node.kind === 'text'
const is_expression = (node: HIRNode): node is RawExpressionNode => node.kind === 'expression'
const is_element = (node: HIRNode): node is ElementNode => node.kind === 'element'

function get_semantics(node: ElementNode, context: Phase03Context): Semantics {
  const semantics = context.semantics.get(node.id)

  if (semantics === undefined) {
    throw new Error(`[03-00-desugaring] Missing semantics for element #${node.id} (<${node.tag}>)`)
  }

  return semantics
}

function get_verdicts(node: HIRNode, context: Phase03Context): NodeVerdict {
  const verdict = context.verdicts.get(node.id)

  if (verdict === undefined) {
    throw new Error(`[03-00-desugaring] Missing verdict for node #${node.id} (${node.kind})`)
  }

  return verdict
}

function desugar_event_expression(expr: types.Expression, ids: NodeIdGenerator): DesugaredEvent {
  if (
    types.isArrayExpression(expr) &&
    expr.elements.length === 2 &&
    expr.elements[0] && types.isExpression(expr.elements[0]) &&
    expr.elements[1] && types.isExpression(expr.elements[1])
  ) {
    return {
      handler: { id: ids.next(), kind: 'expression', expression: expr.elements[0] },
      payload: { id: ids.next(), kind: 'expression', expression: expr.elements[1] },
    }
  }

  return {
    handler: { id: ids.next(), kind: 'expression', expression: expr },
  }
}

const desugar_static_text: Step<HIRNode, DesugaringNode, Phase03Context> = pipe(
  guard(is_text),
  node => {
    return {
      id: node.id,
      kind: 'static-text',
      value: node.text
    }
  }
)

const desugar_dynamic_text: Step<HIRNode, DynamicText, Phase03Context> = pipe(
  guard(is_expression),
  (node, context) => {
    const verdict = get_verdicts(node, context)

    return {
      id: node.id,
      kind: 'dynamic-text',
      value: node,
      dirty_mask: verdict.dirty_mask
    }
  }
)

const desugar_native_element: Step<HIRNode, DesugaringNode, Phase03Context> = pipe(
  guard(is_element),
  (node, context) => {
    const semantics = get_semantics(node, context)

    if (semantics.kind !== 'native-element') {
      return null
    }

    const verdict = get_verdicts(node, context)
    const children = context.visit_many(node.children, context)

    if (verdict.is_static) {
      return {
        id: node.id,
        kind: 'static-element',
        tag: node.tag,
        static_attributes: semantics.statics,
        children
      }
    }

    const events: Record<string, DesugaredEvent> = {}

    for (const [key, event] of Object.entries(semantics.events)) {
      events[key] = desugar_event_expression(event.expression, context.ids)
    }

    return {
      id: node.id,
      kind: 'dynamic-element',
      tag: node.tag,
      static_attributes: semantics.statics,
      dynamic_attributes: semantics.dynamics,
      events: events,
      children
    }
  }
)

const desugar_loop: Step<HIRNode, DesugaringNode, Phase03Context> = pipe(
  guard(is_element),
  (node, context) => {
    const semantics = get_semantics(node, context)

    if (semantics.kind !== 'for-loop') {
      return null
    }

    const verdict = get_verdicts(node, context)
    const body = context.visit_many(node.children, context)

    if (verdict.strategy === 'SoA') {
      return {
        id: node.id,
        kind: 'soa-loop',
        boundary: verdict.boundary,
        source: semantics.select_attribute.value,
        dirty_mask: verdict.dirty_mask,
        body
      }
    }

    return {
      id: node.id,
      kind: 'aos-loop',
      boundary: verdict.boundary,
      source: semantics.select_attribute.value,
      dirty_mask: verdict.dirty_mask,
      body
    }
  }
)

const desugar_branch: Step<HIRNode, DesugaringNode, Phase03Context> = pipe(
  guard(is_element),
  (node, context) => {
    const semantics = get_semantics(node, context)

    if (semantics.kind === 'branch-tail') {
      return null
    }

    if (semantics.kind !== 'branch-head') {
      return null
    }

    const verdict = get_verdicts(node, context)

    const branches: { readonly condition?: RawExpressionNode, readonly body: readonly DesugaringNode[] }[] = [
      {
        condition: semantics.condition.value,
        body: context.visit_many(node.children, context)
      }
    ]

    for (const tail_node of semantics.tail) {
      if (!is_element(tail_node)) {
        continue
      }

      const tail_semantics = get_semantics(tail_node, context)

      if (tail_semantics.kind !== 'branch-tail') {
        continue
      }

      branches.push({
        condition: tail_semantics.condition === null ? null : tail_semantics.condition.value,
        body: context.visit_many(tail_node.children, context)
      })
    }

    return {
      id: node.id,
      kind: 'branch-block',
      boundary: verdict.boundary,
      dirty_mask: verdict.dirty_mask,
      branches
    }
  }
)

const desugar_let: Step<HIRNode, DesugaringNode, Phase03Context> = pipe(
  guard(is_element),
  (node, context) => {
    const semantics = get_semantics(node, context)

    if (semantics.kind !== 'let-scope') {
      return null
    }

    const entries = Object.entries(semantics.variables)

    let current_body: readonly DesugaringNode[] = context.visit_many(node.children, context)

    for (let index = entries.length - 1; index >= 0; index--) {
      const [name, initializer] = entries[index]

      const id = index === 0 ? node.id : context.ids.next()

      const scope_node: LocalScope = {
        id,
        kind: 'local-scope',
        name,
        initializer,
        body: current_body
      }

      current_body = [scope_node]
    }

    return current_body[0] as LocalScope
  }
)

const desugar_mount_call: Step<HIRNode, DesugaringNode, Phase03Context> = pipe(
  guard(is_element),
  (node, context) => {
    const semantics = get_semantics(node, context)

    if (semantics.kind !== 'mount-call') {
      return null
    }

    return {
      id: node.id,
      kind: 'mount-call',
      value: semantics.value
    }
  }
)

const desugar_component_call: Step<HIRNode, SubroutineCall, Phase03Context> = pipe(
  guard(is_element),
  (node, context) => {
    const semantics = get_semantics(node, context)

    if (semantics.kind !== 'component-call') {
      return null
    }

    const args: Record<string, HIRNode> = {}

    for (const attribute of semantics.attributes) {
      args[attribute.name] = attribute.kind === 'named' ? attribute.value : { id: context.ids.next(), kind: 'text', text: 'true' }
    }

    return {
      id: node.id,
      kind: 'subroutine-call',
      target: semantics.name,
      arguments: args
    }
  }
)

const desugar_target_boundary: Step<HIRNode, DesugaringNode, Phase03Context> = pipe(
  guard(is_element),
  (node, context) => {
    const semantics = get_semantics(node, context)

    if (semantics.kind !== 'target-boundary') {
      return null
    }

    const verdict = get_verdicts(node, context)
    const body = context.visit_many(node.children, context)

    return {
      id: node.id,
      kind: 'target-boundary',
      target_id: semantics.target_id,
      dirty_mask: verdict.dirty_mask,
      context_expression: semantics.context_expression,
      body,
    }
  }
)

const desugar_single: Step<HIRNode, DesugaringNode, Phase03Context> = choice(
  desugar_static_text,
  choice(
    desugar_dynamic_text,
    choice(
      desugar_loop,
      choice(
        desugar_branch,
        choice(
          desugar_let,
          choice(
            desugar_mount_call,
            choice(
              desugar_target_boundary,
              choice(
                desugar_component_call,
                desugar_native_element
              )
            )
          )
        )
      )
    )
  )
)

const desugar_many = iterate(desugar_single)

export function desugar(base_context: Phase0201Context, root: HIRNode): { node: DesugaringNode, context: Phase03Context } {
  const context: Phase03Context = {
    ...base_context,
    desugared_components: new Map(),
    visit_single: desugar_single,
    visit_many: desugar_many
  }

  for (const [name, definition] of base_context.components) {
    context.desugared_components.set(name, desugar_single(definition, context))
  }

  return {
    node: desugar_single(root as HIRNode, context),
    context
  }
}