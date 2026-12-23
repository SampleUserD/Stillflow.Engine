import { types } from '@babel/core'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'
import type { LexicalScope } from '../scope'
import type { ParseContext } from '../context'

export function get_jsx_tag_name(node: types.JSXElement): string | Error {
  const name_node = node.openingElement.name

  if (types.isJSXIdentifier(name_node)) {
    return name_node.name
  }

  if (types.isJSXMemberExpression(name_node)) {
    // Например, Foo.Bar -> 'Foo.Bar'
    const parts: string[] = []
    let current: types.JSXIdentifier | types.JSXMemberExpression = name_node

    while (types.isJSXMemberExpression(current)) {
      parts.unshift(current.property.name)
      current = current.object
    }

    parts.unshift(current.name)

    return parts.join('.')
  }

  return new Error(`Unsupported JSX tag name type: ${name_node.type}`)
}

export function lower_jsx_attr_value(attr: types.JSXAttribute, scope: LexicalScope, ctx: ParseContext): ExpressionIR | Error {
  if (attr.value === null) {
    // Булев атрибут без значения: <input disabled /> -> true
    return { kind: 'literal', value: true }
  }

  if (types.isStringLiteral(attr.value)) {
    return { kind: 'literal', value: attr.value.value }
  }

  if (types.isJSXExpressionContainer(attr.value)) {
    if (types.isJSXEmptyExpression(attr.value.expression)) {
      return new Error(`Empty JSX expression in attribute "${attr.name.name}"`)
    }

    return ctx.lower_expression(attr.value.expression, scope)
  }

  if (types.isJSXElement(attr.value) || types.isJSXFragment(attr.value)) {
    const body = ctx.lower_jsx_element(attr.value, scope)

    if (body instanceof Error) {
      return body
    }

    return { kind: 'jsx-expr', body }
  }

  return new Error(`Unsupported JSX attribute value type`)
}
