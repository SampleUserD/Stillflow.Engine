import { types } from '@babel/core'
import type { SurfaceHIR } from '@/stillflow-final-compiler/00-core/hir.surface'
import type { LexicalScope } from '../scope'
import type { ParseContext } from '../context'

export function parse_target_tag(
  node: types.JSXElement,
  scope: LexicalScope,
  ctx: ParseContext,
  lower_children: (
    children: readonly types.JSXElement['children'][number][],
    scope: LexicalScope
  ) => SurfaceHIR[] | Error
): Extract<SurfaceHIR, { kind: 'target' }> | Error {
  let target_id: string | null = null

  for (const attr of node.openingElement.attributes) {
    if (!types.isJSXAttribute(attr) || !types.isJSXIdentifier(attr.name)) {
      return new Error('"<target>" supports only named attributes')
    }

    if (attr.name.name !== 'id') {
      return new Error(`Unexpected attribute "${attr.name.name}" on "<target>" tag`)
    }

    if (types.isStringLiteral(attr.value)) {
      target_id = attr.value.value
    } else if (
      types.isJSXExpressionContainer(attr.value) &&
      types.isStringLiteral(attr.value.expression)
    ) {
      target_id = attr.value.expression.value
    } else {
      return new Error('"<target>" attribute "id" must be a static string literal')
    }
  }

  if (!target_id) {
    return new Error('"<target>" tag requires a non-empty "id" attribute')
  }

  const body = lower_children(node.children, scope)

  if (body instanceof Error) {
    return body
  }

  return {
    id: ctx.alloc_node_id(),
    kind: 'target',
    target_id,
    body,
  }
}
