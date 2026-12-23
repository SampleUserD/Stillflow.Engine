import { types } from '@babel/core'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { ExpressionIR } from '@/stillflow-final-compiler/00-core/ir.expression'
import type { LexicalScope } from '../scope'
import type { ParseContext } from '../context'
import { lower_jsx_attr_value } from './attribute'
import type { LowerChildrenFn } from './if'

export function parse_for_tag(
  node: types.JSXElement,
  scope: LexicalScope,
  ctx: ParseContext,
  lower_children: LowerChildrenFn
): Extract<SurfaceHIR, { kind: 'for' }> | Error {
  let collection: ExpressionIR | null = null

  for (const attr of node.openingElement.attributes) {
    if (!types.isJSXAttribute(attr) || !types.isJSXIdentifier(attr.name)) {
      return new Error('"<for>" supports only named attributes')
    }

    const name = attr.name.name

    if (name === 'each' || name === 'select') {
      if (collection !== null) {
        return new Error('Duplicate "each" attribute on "<for>"')
      }

      const lowered = lower_jsx_attr_value(attr, scope, ctx)

      if (lowered instanceof Error) {
        return lowered
      }

      collection = lowered
    } else {
      return new Error(`Unexpected attribute "${name}" on "<for>"`)
    }
  }

  if (collection === null) {
    return new Error('"<for>" tag requires an "each" attribute')
  }

  // Тело <for> становится отдельной подпрограммой/функцией при Lambda Lifting
  const loop_scope = scope.child({ is_boundary: true })
  const item = loop_scope.declare('$it', 'for_item')
  const index = loop_scope.declare('$index', 'for_index')

  const body = lower_children(node.children, loop_scope)

  if (body instanceof Error) {
    return body
  }

  // Поднимаем захваты внешних переменных в родительский скоуп
  scope.absorb_captures_from(loop_scope)

  return {
    id: ctx.alloc_node_id(),
    kind: 'for',
    collection,
    item,
    index,
    body,
  }
}
