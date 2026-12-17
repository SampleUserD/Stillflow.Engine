import { HIRNode, Phase0200Context, Step, pipe, guard, choice, ElementNode, NodeId, Attribute, RawExpressionNode } from "@/stillflow-new-compiler/00-00-shared"
import { is_attribute_dynamic, is_attribute_static } from "@/stillflow-new-compiler/01-00-conversion"
import { LexicalScope } from "@/stillflow-new-compiler/vm-abstracts/vm.target"

const get_attribute_value = (attribute: Attribute): HIRNode => {
  return attribute.kind === 'named' ? attribute.value : null
}

const get_static_attribute_value = (attribute: Attribute): string => {
  if (attribute.kind === 'named') {
    if (attribute.value.kind === 'text') {
      return attribute.value.text
    }
  }

  return 'true'
}

export const is_element = (node: HIRNode): node is ElementNode => node.kind === 'element'

export const is_loop = (node: ElementNode): node is ElementNode => node.tag === 'for'
export const is_branch_head = (node: ElementNode): node is ElementNode => node.tag === 'if'
export const is_branch_tail = (node: ElementNode): node is ElementNode => node.tag === 'elif' || node.tag === 'else'
export const is_let = (node: ElementNode): node is ElementNode => node.tag === 'let'
export const is_mount_call = (node: ElementNode): node is ElementNode => node.tag === 'mount'
export const is_component_call = (node: ElementNode): node is ElementNode => /^[A-Z]/.test(node.tag)
export const is_target_boundary = (node: ElementNode): node is ElementNode => node.tag === 'target'

function resolve_component_name(tag: string, scope: LexicalScope | null, scope_keys: ReadonlyMap<LexicalScope, string>): string {
  for (let current = scope; current; current = current.parent) {
    if (current.components.has(tag)) {
      const prefix = scope_keys.get(current)
      return prefix ? `${prefix}$${tag}` : tag
    }
  }

  return tag
}

const classify_leaf: Step<HIRNode, HIRNode, Phase0200Context> = (node, context) => {
  if (node.kind === 'expression' || node.kind === 'text') {
    context.scopes.set(node.id, context.scope)

    return node
  }

  return null
}

const classify_loop: Step<HIRNode, HIRNode, Phase0200Context> = pipe(
  guard(is_element),
  pipe(
    guard(is_loop),
    (node, context) => {
      context.scopes.set(node.id, context.scope)

      const select_attribute = node.attributes.find(attribute => attribute.name === 'select')

      if (select_attribute === undefined) {
        return null
      }

      if (select_attribute.kind === 'boolean') {
        return null
      }

      if (select_attribute.value.kind !== 'expression') {
        return null
      }

      context.semantics.set(node.id, {
        kind: 'for-loop',
        select_attribute: select_attribute as { readonly kind: 'named', readonly name: string, readonly value: RawExpressionNode }
      })

      context.visit_many(node.children, {
        ...context,
        scope: context.scope.enter_loop()
      })

      return node
    }
  )
)

const classify_let: Step<HIRNode, HIRNode, Phase0200Context> = pipe(
  guard(is_element),
  pipe(
    guard(is_let),
    (node, context) => {
      context.scopes.set(node.id, context.scope)

      const variables = Object.fromEntries(
        node.attributes.map(attribute => {
          const value = get_attribute_value(attribute)

          context.visit_single(value, context)

          return [attribute.name, value]
        })
      )

      context.semantics.set(node.id, {
        kind: 'let-scope',
        variables
      })

      context.visit_many(node.children, {
        ...context,
        scope: context.scope.enter_let(Object.keys(variables))
      })

      return node
    }
  )
)

const classify_mount_call: Step<HIRNode, HIRNode, Phase0200Context> = pipe(
  guard(is_element),
  pipe(
    guard(is_mount_call),
    (node, context) => {
      context.scopes.set(node.id, context.scope)

      const it_attribute = node.attributes.find(attribute => attribute.name === 'it')

      if (it_attribute === undefined) {
        return null
      }

      if (it_attribute.kind === 'boolean') {
        return null
      }

      if (it_attribute.value.kind !== 'expression') {
        return null
      }

      context.semantics.set(node.id, {
        kind: 'mount-call',
        value: it_attribute.value
      })

      return node
    }
  )
)

const classify_component_call: Step<HIRNode, HIRNode, Phase0200Context> = pipe(
  guard(is_element),
  pipe(
    guard(is_component_call),
    (node, context) => {
      context.scopes.set(node.id, context.scope)

      node.attributes.forEach(attribute => {
        if (attribute.kind === 'named') {
          context.visit_single(attribute.value, context)
        }
      })

      const resolved_name = resolve_component_name(node.tag, context.active_lexical_scope, context.scope_keys)

      context.semantics.set(node.id, {
        kind: 'component-call',
        name: resolved_name,
        attributes: node.attributes
      })

      context.visit_many(node.children, {
        ...context,
        scope: context.scope.enter_component(resolved_name, node.attributes.map(attribute => attribute.name))
      })

      return node
    }
  )
)

const classify_native_element: Step<HIRNode, HIRNode, Phase0200Context> = pipe(
  guard(is_element),
  (node, context) => {
    context.scopes.set(node.id, context.scope)

    const statics = node.attributes.filter(attribute => is_attribute_static(attribute)).map(attribute => [attribute.name, get_static_attribute_value(attribute)])
    const dynamics = node.attributes.filter(attribute => is_attribute_dynamic(attribute) && !(attribute.name.startsWith('on') || attribute.name.startsWith('sf:'))).map(attribute => [attribute.name, get_attribute_value(attribute)])
    const events = node.attributes.filter(attribute => is_attribute_dynamic(attribute) && (attribute.name.startsWith('on') || attribute.name.startsWith('sf:'))).map(attribute => [attribute.name.startsWith('sf:') ? attribute.name.slice(3) : attribute.name.slice(2), get_attribute_value(attribute)])

    context.semantics.set(node.id, {
      kind: 'native-element',
      statics: Object.fromEntries(statics),
      dynamics: Object.fromEntries(dynamics),
      events: Object.fromEntries(events),
    })

    context.visit_many(node.children, context)

    return node
  }
)

const classify_target_boundary: Step<HIRNode, HIRNode, Phase0200Context> = pipe(
  guard(is_element),
  pipe(
    guard(is_target_boundary),
    (node, context) => {
      context.scopes.set(node.id, context.scope)

      const id_attribute = node.attributes.find((attribute) => attribute.name === 'id')
      const context_attribute = node.attributes.find((attr) => attr.name === 'context')

      if (id_attribute === undefined || id_attribute.kind !== 'named' || id_attribute.value.kind !== 'text') {
        throw new Error(`[Semantics] <target> requires a static string 'id' attribute (e.g. <target id="ssr">)`)
      }

      let context_expression: RawExpressionNode | undefined

      if (context_attribute !== undefined) {
        if (context_attribute.kind !== 'named' || context_attribute.value.kind !== 'expression') {
          throw new Error(`[Semantics] <target> 'context' attribute must be an expression`)
        }

        context.visit_single(context_attribute.value, context)

        context_expression = context_attribute.value
      }

      context.semantics.set(node.id, {
        kind: 'target-boundary',
        target_id: id_attribute.value.text,
        context_expression
      })

      context.visit_many(node.children, context)

      return node
    }
  )
)

export const classify = choice(
  classify_loop,
  choice(
    classify_let,
    choice(
      classify_component_call,
      choice(
        classify_mount_call,
        choice(
          classify_target_boundary,
          choice(
            classify_native_element,
            classify_leaf
          )
        )
      )
    )
  )
)