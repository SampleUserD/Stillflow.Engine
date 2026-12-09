import { HIRNode, Phase0200Context, Step, pipe, guard, choice, ElementNode, NodeId, Attribute, RawExpressionNode } from "@/stillflow-new-compiler/00-00-shared"
import { is_attribute_dynamic, is_attribute_static } from "@/stillflow-new-compiler/01-00-conversion"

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
export const is_component_call = (node: ElementNode): node is ElementNode => /^[A-Z]/.test(node.tag)

const classify_loop: Step<HIRNode, HIRNode, Phase0200Context> = pipe(
  guard(is_element),
  pipe(
    guard(is_loop),
    (node, context) => {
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

      context.visit_many(node.children, context)

      return node
    }
  )
)

const classify_let: Step<HIRNode, HIRNode, Phase0200Context> = pipe(
  guard(is_element),
  pipe(
    guard(is_let),
    (node, context) => {
      context.semantics.set(node.id, {
        kind: 'let-scope',
        variables: Object.fromEntries(node.attributes.map(attribute => [attribute.name, get_attribute_value(attribute)]))
      })

      context.visit_many(node.children, context)

      return node
    }
  )
)

const classify_component_call: Step<HIRNode, HIRNode, Phase0200Context> = pipe(
  guard(is_element),
  pipe(
    guard(is_component_call),
    (node, context) => {
      context.semantics.set(node.id, {
        kind: 'component-call',
        name: node.tag,
        attributes: node.attributes
      })

      context.visit_many(node.children, context)

      return node
    }
  )
)

const classify_native_element: Step<HIRNode, HIRNode, Phase0200Context> = pipe(
  guard(is_element),
  (node, context) => {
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

export const classify = choice(
  classify_loop,
  choice(
    classify_let,
    choice(
      classify_component_call,
      classify_native_element
    )
  )
)